"use strict";

// Two short original PCM cues for the existing companion audio channel.
const fs = require("node:fs");
const path = require("node:path");
const rate = 24000;
for (const [name, notes] of Object.entries({ confirm: [660], complete: [523, 784] })) {
  const count = rate * notes.length / 8;
  const wav = Buffer.alloc(44 + count * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const note = i * 8 / rate;
    const t = note % 1;
    const gain = Math.sin(Math.PI * t) * Math.exp(-3 * t);
    wav.writeInt16LE(Math.round(12000 * gain * Math.sin(Math.PI * t * notes[Math.floor(note)] / 4)), 44 + i * 2);
  }
  fs.writeFileSync(path.join(__dirname, "../assets/sounds/orbit-" + name + ".wav"), wav);
}
