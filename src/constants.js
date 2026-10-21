'use strict';
// Oyuncu not türleri (eski paneldeki 1-4 ile uyumlu)
const NOTE_TYPES = {
  1: { label: 'Uyarı', cls: 'b-red' },
  2: { label: 'Dikkat', cls: 'b-orange' },
  3: { label: 'Kritik', cls: 'b-purple' },
  4: { label: 'Övgü', cls: 'b-green' },
  5: { label: 'Bilgi', cls: 'b-blue' },
};
module.exports = { NOTE_TYPES };
