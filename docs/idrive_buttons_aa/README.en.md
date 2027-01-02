# iDrive Buttons AA: Android Auto and gestures on the iDrive controller

*Українською: [README.md](README.md)*

> **Test version 0.1.0.** Checked on a PC, not run in a car yet: see [What is checked and what is not](#what-is-checked-and-what-is-not).
> Unofficial, not from BMW, at your own risk ([LEGAL.md](../../LEGAL.md)).

A fork of [iDrive Buttons](https://github.com/shakhid/idrive7-apps) (by shakhid, MIT) for Android Auto. You choose what the
buttons, the joystick and the touchpad on the knob do.

![The page "Buttons"](img/buttons_en.png)

![The page "Touchpad"](img/pad_en.png)

## New against the original

- **Android Auto** as an action: its main screen, or its maps, music and phone (if the car has screens of their own for them).
- The **OPTION** button: pressed and held.
- **Gestures on the knob's touchpad**: swipe up, down, left, right and a double tap, each with its own action, the volume too.
- Nothing for the iPhone (CarPlay, Siri). With an iPhone take the original.

## What works right after the installation

| You do | It does |
|---|---|
| Press NAV | Android Auto |
| Swipe up / down | volume up / down; swipe on and it goes on |
| Swipe left / right | previous / next track |
| Double tap | Android Auto |
| The other buttons and the joystick | BMW's own |

Without a phone "Mobile devices" opens instead of Android Auto. That can be changed.

Actions to choose from: Android Auto and its parts, next and previous track, BMW map, Apps, COM menu, Mobile devices, Sport
Displays, Tyre pressure, Trip data, Home menu. The volume is for gestures only.

## Installation

1. **Remove the original iDrive Buttons and Auto Drive Mode X** if you have them: two apps would answer one button. The page
   "Buttons" warns while the original still runs.
2. Store → the source `Zakh294/bmw-sugar-apps` → **iDrive Buttons AA** → Install.
3. Check that **iDrive Buttons AA service** is installed too. If the Store left it out, install it by hand from the same source.
4. Restart the car: the service works from the screen's next start. Without it everything works too, but BMW's menu flashes
   before your screen.

The drawn pages need the renderer the other apps use (GPU renderer or mgu-render). Without it every setting is in the plain menu.

## If Android Auto does not open

1. The app → **Settings → Android Auto → Open Android Auto**. The line above says what the car answered.
2. If it refused: **Show me its screen**, then open Android Auto by hand within a minute and leave it in front for 5 seconds.
   The app remembers that screen and opens it by its number.
3. Still nothing: **Settings → Log → To your phone (QR)**, take a photo of the pages and send them in an issue.

## If something is in the way

- **All buttons as BMW's**: the button at the top of the page "Buttons" (press twice), or hold **MENU for 25 seconds**.
- The gestures have a switch of their own on the page "Touchpad". While you turn or press the knob there are none.
- Letters with the finger: while BMW or DeX Drive uses the pad the gestures should be silent. If the car does not tell, a swipe
  while writing may count: switch the gestures off then, and report it.
- The service is loaded with BMW's screen. If the screen fails to start twice in a row, it switches itself off.

## What is checked and what is not

| Checked on a PC | Only the car will tell |
|---|---|
| Buttons, holds, joystick, gestures, volume, tracks on a made-up car (`test/idrive_buttons_aa/unit.js`), on Node 8 too | Whether the car opens Android Auto for the app: it takes the screens' names from the car's own description |
| The service: hides a press, OPTION's too, passes the rest; works beside the original's (`buttongate_test.js`) | Whether OPTION is button 3, as it must be by elimination |
| The pages in Ukrainian and English (`pages.js`) | Whether the car lets an app change the volume |
| | Whether the car tells that the pad is taken by letters |

## How it works

- Buttons and joystick are read from `FrontCCU`, the finger from `ControllerElements.ZBETouchFrontSide`. The pad gives places only
  in touch mode, so the app turns that on (`ccsControlTouchCCU`) and gives it back when the gestures are off.
- Android Auto: the method `requestProjectedUi` of `AndroidAutoProjectedManager`; the second way is the screen's number.
- Volume: the audio manager's `volumeStep`, one step at a time, as the volume knob.
- The service `sugar-buttongate` (`native/idrive_buttons_aa`) is shakhid's `nav-buttongate` 0.2.7 with OPTION and folders of its
  own, so it can stand beside the original.

[What's new](CHANGELOG.en.md)
