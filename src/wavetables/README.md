# Wavetables

Every `.wav` file in this folder is a table of the Wavetable module. A new file shows up in the
module's list by itself (no code to change).

- **File name:** `NN-name.wav`, for example `09-glass.wav`. `NN` is the table's permanent id: patches
  store that number, so never reuse or renumber one. The name (hyphens become spaces) is what the
  user sees. Tables are listed in id order. Files that do not fit the pattern are ignored.
- **Content:** mono, 2048 samples per wave ("frame"), all frames one after another (the usual
  wavetable format, as in Serum). 16-, 24-, 32-bit PCM or 32-bit float. Use at least 2 frames; 32 is
  what the built-in tables use. Aim for a peak of 1 in every frame, so Position never changes the
  loudness. DC offset is removed automatically; the band-limiting for high notes is done at load.
- **Built-in tables** are made by `node scripts/make-wavetables.mjs` (maths only, so no licences).
