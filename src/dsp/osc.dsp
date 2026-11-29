// Oscillator: sine, triangle, sawtooth and square with suppressed aliasing.
//
// Input 0: pitch in octaves relative to C4 (0 = 261.63 Hz, +1 = one octave up).
// Input 1: tune modulation (+-1 = +-24 semitones, the whole Tune knob range).
// Input 2: pulse width modulation for the square (+-1 moves the width by +-45 points).
// Input 3: frequency modulation, exponential: the "fm" knob sets octaves per unit of signal.
// Input 4: hard sync: every rising zero crossing sends the phase back to the start.
// An unpatched input is silence, which leaves the knob as it is.
// All four waveforms share one phase, so switching is seamless (5 ms crossfade).
//
// Anti-aliasing: the oscillator runs at twice the sample rate, as two interleaved streams (A: the
// samples at the output rate, B: the ones half a step later), with the 4-point BLEP of the saw and
// square and the 2-point PolyBLAMP of the triangle at the doubled rate. A half-band filter
// (63 taps, flat to 20 kHz, 75 dB down from 28 kHz) then brings it back to the output rate, which
// removes what lies above the new Nyquist before it can fold back. Measured at 48 kHz, aliasing
// below 20 kHz relative to the harmonics: saw and square -67..-88 dB, triangle -59..-75 dB, sine
// -87..-95 dB (the one-rate BLEP version had -39..-56 dB below 20 kHz).
// The filter delays the sound by about 15 samples (0.3 ms) and, as any band-limited square does,
// overshoots the corners by about 10 %.
// Unlike DPW oscillators these stay stable under sudden pitch jumps.

declare name "osc";

import("stdfaust.lib");

C4 = 261.6255653;

first = 1 - 1';
smo = si.polySmooth(first, 1 - 44.1 / ma.SR, 1);

wave  = hslider("wave", 2, 0, 3, 1);
tune  = hslider("tune", 0, -24, 24, 1) : smo;
fine  = hslider("fine", 0, -100, 100, 0.01) : smo;
level = hslider("level", 0.7, 0, 1, 0.0001) : smo;
pw    = hslider("pw", 0.5, 0.05, 0.95, 0.0001) : smo;
fmAmt = hslider("fm", 0, 0, 4, 0.001) : smo;

clip1(x) = max(-1.0, min(1.0, x));

freq(pitch, tm, fmv) = C4 * pow(2.0, pitch + (tune + 24 * clip1(tm)) / 12 + fine / 1200 + fmAmt * max(-2.0, min(2.0, fmv))) : max(0.0) : min(0.25 * ma.SR);

sq(v) = v * v;
blep(x) = 2 * r * (abs(x) < 2)
with {
  x2 = x * x;
  x3 = x2 * x;
  x4 = x2 * x2;
  r = ba.if(x < -1, sq(sq(2 + x)) / 24,
      ba.if(x < 0, 0.5 + 2 * x / 3 - x3 / 3 - x4 / 8,
      ba.if(x < 1, -0.5 + 2 * x / 3 - x3 / 3 + x4 / 8,
      0 - sq(sq(2 - x)) / 24)));
};
blamp(x) = u * u * u / 6 * (abs(x) < 1) with { u = 1 - abs(x); };
dist(p, c, dt) = d / dt with { d0 = p - c; d = d0 - (d0 > 0.5) + (d0 < -0.5); };

weight(i) = (int(wave + 0.5) == i) : si.polySmooth(first, ba.tau2pole(0.005), 1);

// The core: phase p advances by dt per sample (A), pB is half a step later (B). The band-limited
// corrections work in units of the doubled rate (dt2 = dt / 2). Gives A and B.
core(f, pwmv, e) = aOut, bOut
with {
  dt = f / ma.SR;
  dt2 = dt / 2;
  step(prev) = select2(e, ma.frac(prev + dt), 0);
  p = step ~ _;
  pB = ma.frac(p + dt2);
  pOld = ma.frac(p@1 + dt);
  pwE = max(2 * dt2, min(1 - 2 * dt2, pw + 0.45 * clip1(pwmv))) : max(0.02) : min(0.98);
  sqrLevel(q) = ((ba.if(q < pwE, 1, -1)) - (2 * pwE - 1)) / (2 * max(pwE, 1 - pwE));
  sineAt(q) = rdtable(65536, os.sinwaveform(65536), int(q * 65536));
  triAt(q) = 1 - 4 * abs(q - 0.5);
  sawAt(q) = 2 * q - 1;

  shape(q) = sineAt(q) * weight(0) + tri * weight(1) + saw * weight(2) + sqr * weight(3)
  with {
    saw = sawAt(q) - blep(dist(q, 0, dt2));
    sqrRaw = ba.if(q < pwE, 1, -1) + blep(dist(q, 0, dt2)) - blep(dist(q, pwE, dt2));
    sqr = (sqrRaw - (2 * pwE - 1)) / (2 * max(pwE, 1 - pwE));
    tri = triAt(q) + 8 * dt2 * blamp(dist(q, 0, dt2)) - 8 * dt2 * blamp(dist(q, 0.5, dt2));
  };

  jump = e * ((0 - sineAt(pOld)) * weight(0)
            + (triAt(0) - triAt(pOld)) * weight(1)
            + (sawAt(0) - sawAt(pOld)) * weight(2)
            + (sqrLevel(0) - sqrLevel(pOld)) * weight(3));
  wrapJump = e * (-2 * weight(2) + 2 / (2 * max(pwE, 1 - pwE)) * weight(3));
  rest = jump - wrapJump;

  // A is the sample at the reset itself; B (delayed by one sample, it is the one before A) gets
  // the taps before and after it.
  aOut = shape(p) + 0.5 * rest * blep(0);
  bOut = shape(pB)@1 + 0.5 * (jump * blep(-1) + rest@1 * blep(1));
};

// Half-band decimation filter (Kaiser, 63 taps at the doubled rate): the even taps act on A, the
// single odd tap (the centre, 0.5) on B.
decim(a, b) = sum(i, 32, a@(i) * ba.take(i + 1, coefs)) + 0.5 * b@(15)
with {
  coefs = (-0.0000382907631, 0.000151241143, -0.000379326160, 0.000783731674, -0.00144214259, 0.00245061565, -0.00392703055, 0.00601852261, -0.00891775067, 0.0128984714, -0.0183954836, 0.0261976263, -0.0379782748, 0.0581045268, -0.102684318, 0.317156898, 0.317156898, -0.102684318, 0.0581045268, -0.0379782748, 0.0261976263, -0.0183954836, 0.0128984714, -0.00891775067, 0.00601852261, -0.00392703055, 0.00245061565, -0.00144214259, 0.000783731674, -0.000379326160, 0.000151241143, -0.0000382907631);
};

trigger(x) = (x > 0) * (x@1 <= 0);

// Meters for the knobs' live arcs: the knob as heard (knob plus modulation) plus 1000, or 0 while the
// input is silent (nothing patched). The panel's knobs read "mod.<param>" and draw the arc from it.
modOffset = 1000;
silentIn(x) = abs(x) < 0.0001;
liveTune(tm) = (tune + 24 * clip1(tm) + modOffset) * (1 - silentIn(tm));
liveWidth(pwmv) = (max(0.05, min(0.95, pw + 0.45 * clip1(pwmv))) + modOffset) * (1 - silentIn(pwmv));
tuneMeter = _ <: (_, (liveTune : vbargraph("mod.tune", -2000, 2000))) : attach;
widthMeter = _ <: (_, (liveWidth : vbargraph("mod.pw", -2000, 2000))) : attach;

process(pitch, tm, pwmv, fmv, sy) = core(freq(pitch, tm : tuneMeter, fmv), pwmv : widthMeter, trigger(sy)) : decim : *(level);
