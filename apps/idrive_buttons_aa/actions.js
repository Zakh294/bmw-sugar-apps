'use strict';
/*
 * actions.js - what a button, the joystick or a gesture can do. One list for the engine, the settings (app.json; the unit test
 * keeps them equal) and the pages.
 *   aa...: Android Auto or one of its parts (aa.js); a name of SCREENS: a screen of BMW's; next / prev: a track; radio: radio.js; volup / voldown: the
 *   volume, gestures only; 'bmw' (a press) and 'none' (a hold, a gesture): nothing of ours.
 */
// the HMI's numbers of its screens (HMIContext.currentGraphicalContext), found by shakhid with NAV Probe on a BMW G30. Without
// focusIndex the app reads it from the car once the screen has been in front (screens.js)
const SCREENS = {
    apps: { visibleContext: 20588, focusIndex: 23259, listIndex: 1 },
    bmwmap: { visibleContext: 20027 },
    sport: { visibleContext: 21093 },
    tyres: { visibleContext: 20398 },
    trip: { visibleContext: 20711 },
    mobile: { visibleContext: 20214 },
    com: { visibleContext: 20003, focusIndex: 0, listIndex: 0 },
    home: { visibleContext: 20000, focusIndex: 0, listIndex: 0 },
    media: { visibleContext: 20032 },            // what plays (the radio's screen too); not in the lists: "radio" opens it
};
const AA = { aa: 'main', aamaps: 'maps', aamusic: 'music', aaphone: 'phone' };
const TRACKS = { next: 'ITEM_NEXT', prev: 'ITEM_PREV' };
const VOLUME = { volup: 1, voldown: -1 };
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

const NAMES = {
    aa: ['Android Auto', 'Android Auto'],
    aamaps: ['Android Auto: мапа', 'Android Auto: maps'],
    aamusic: ['Android Auto: музика', 'Android Auto: music'],
    aaphone: ['Android Auto: телефон', 'Android Auto: phone'],
    next: ['Наступний трек', 'Next track'],
    prev: ['Попередній трек', 'Previous track'],
    radio: ['Радіо', 'Radio'],
    volup: ['Гучніше', 'Volume up'],
    voldown: ['Тихіше', 'Volume down'],
    bmwmap: ['Мапа BMW', 'BMW map'],
    apps: ['Програми', 'Apps'],
    com: ['Меню COM', 'COM menu'],
    mobile: ['Мобільні пристрої', 'Mobile devices'],
    sport: ['Спорт-дисплеї', 'Sport Displays'],
    tyres: ['Тиск у шинах', 'Tyre pressure'],
    trip: ['Дані поїздки', 'Trip data'],
    home: ['Головне меню', 'Home menu'],
};
const BUTTON = ['aa', 'aamaps', 'aamusic', 'aaphone', 'next', 'prev', 'radio', 'bmwmap', 'apps', 'com', 'mobile', 'sport', 'tyres', 'trip', 'home'];
// what a gesture set to Android Auto opens when it is in front already
const AGAIN = ['radio', 'bmwmap', 'apps', 'com', 'mobile', 'trip', 'home'];
const GESTURE = ['volup', 'voldown'].concat(BUTTON);

module.exports = {
    SCREENS, AA, TRACKS, VOLUME, NAMES, BUTTON, GESTURE, AGAIN,
    isScreen: (a) => own(SCREENS, a) && own(NAMES, a), isAa: (a) => own(AA, a), isTrack: (a) => own(TRACKS, a), isVolume: (a) => own(VOLUME, a),
    /** is it an action of ours (not 'bmw', 'none' or an unknown word) */
    isOurs: (a) => own(NAMES, a),
};
