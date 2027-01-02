'use strict';
/*
 * view.js - the language of the drawn pages: Ukrainian (default) or English, by the setting "language". No car code here.
 */
let lang = 'uk';
const tr = (uk, en) => (lang === 'en' ? en : uk);
module.exports = { tr, setLanguage(v) { lang = v === 'en' ? 'en' : 'uk'; }, language: () => lang };
