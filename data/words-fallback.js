/*
 * Fallback mirror of data/words.json so opening index.html directly via file://
 * works seamlessly without browser CORS restrictions on fetch().
 */
(function (global) {
  'use strict';

  global.Crossword = global.Crossword || {};
  global.Crossword.FALLBACK_WORDS = [
    { word: 'PLANET', clue: 'Orbiting celestial body' },
    { word: 'ORBIT', clue: 'Curved path around a star or moon' },
    { word: 'SOLAR', clue: 'Powered by the sun' },
    { word: 'COMET', clue: 'Icy traveler with a glowing tail' },
    { word: 'NEBULA', clue: 'Vast interstellar cloud of gas and dust' },
    { word: 'STARLIGHT', clue: 'Faint nighttime glow from distant suns' },
    { word: 'HORIZON', clue: 'Line where the sky appears to meet earth' },
    { word: 'COMPASS', clue: 'Magnetic instrument that points north' },
    { word: 'LANTERN', clue: 'Portable lamp with a protective glass frame' },
    { word: 'ANCHOR', clue: 'Heavy hook that holds a ship in place' },
    { word: 'HARBOR', clue: 'Sheltered waters where vessels dock' },
    { word: 'ISLAND', clue: 'Landmass completely surrounded by water' },
    { word: 'OCEAN', clue: 'Vast expanse of salt water' },
    { word: 'CORAL', clue: 'Colorful marine organism that builds reefs' },
    { word: 'TIDAL', clue: 'Relating to the rise and fall of the sea' },
    { word: 'CANYON', clue: 'Deep gorge carved over ages by a river' },
    { word: 'SUMMIT', clue: 'Highest peak of a mountain' },
    { word: 'GLACIER', clue: 'Slow-moving river of dense ice' },
    { word: 'FOREST', clue: 'Dense woodland filled with trees' },
    { word: 'MEADOW', clue: 'Open field of grass and wildflowers' },
    { word: 'RIVER', clue: 'Flowing freshwater channel to the sea' },
    { word: 'BRIDGE', clue: 'Structure spanning a road or waterway' },
    { word: 'CASTLE', clue: 'Fortified medieval stone residence' },
    { word: 'GARDEN', clue: 'Cultivated plot for flowers or herbs' },
    { word: 'ORCHARD', clue: 'Grove planted with fruit trees' },
    { word: 'HARVEST', clue: 'Autumn gathering of ripe crops' },
    { word: 'AUTUMN', clue: 'Season when leaves turn amber and fall' },
    { word: 'WINTER', clue: 'Coldest season of the year' },
    { word: 'THUNDER', clue: 'Rumbling boom following lightning' },
    { word: 'RAINBOW', clue: 'Multicolored arc seen after a storm' },
    { word: 'BREEZE', clue: 'Gentle, refreshing wind' },
    { word: 'CLOUD', clue: 'Fluffy mass of condensed water vapor' },
    { word: 'EMBER', clue: 'Glowing coal left in a dying fire' },
    { word: 'FLAME', clue: 'Dancing tongue of fire' },
    { word: 'SHADOW', clue: 'Dark silhouette cast by blocking light' },
    { word: 'MIRROR', clue: 'Reflective glass surface' },
    { word: 'CRYSTAL', clue: 'Clear mineral with geometric facets' },
    { word: 'SILVER', clue: 'Precious gleaming white metal' },
    { word: 'SONATA', clue: 'Classical instrumental composition' },
    { word: 'MELODY', clue: 'Catchy sequence of musical notes' },
    { word: 'ECHO', clue: 'Sound reflected off canyon walls' },
    { word: 'DAWN', clue: 'First light of morning' },
    { word: 'WAVE', clue: 'Rolling crest of ocean water' },
    { word: 'RIDDLE', clue: 'Clever question with a tricky answer' }
  ];
})(typeof window !== 'undefined' ? window : globalThis);
