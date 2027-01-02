# iDrive Buttons AA: Android Auto and gestures on the iDrive controller

*Українською: [README.md](README.md)*

> **Test version 0.2.0.** 0.1.0 was tried in the car, what is new in 0.2.0 only on a PC so far: see [What is checked and what is not](#what-is-checked-and-what-is-not).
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
| Double tap with Android Auto in front | the radio; one more brings Android Auto and its sound back |
| The other buttons and the joystick | BMW's own |

Without a phone "Mobile devices" opens instead of Android Auto. That can be changed.

Actions to choose from: Android Auto and its parts, next and previous track, the radio, BMW map, Apps, COM menu, Mobile devices, Sport
Displays, Tyre pressure, Trip data, Home menu. The volume is for gestures only.

The sensitivity of the swipes is a slider (the page "Touchpad" → "Sensitivity"): from a long swipe of 15 mm to a short one of
5 mm. Turn the knob or drag it with a finger, and try a swipe right there.

![The sensitivity slider](img/slider_en.png)

## Installation

1. **Remove the original iDrive Buttons and Auto Drive Mode X** if you have them: two apps would answer one button. The page
   "Buttons" warns while the original still runs.
2. Store → the source `Zakh294/bmw-sugar-apps` → **iDrive Buttons AA** → Install.
3. Check that **iDrive Buttons AA service** is installed too. If the Store left it out, install it by hand from the same source.
4. Restart the car: the service works from the screen's next start. **Without it tracks in Android Auto do not
   change**, and BMW's menu flashes before your screen. Coming from 0.1.0, update the service too. The original's service
   (`nav-buttongate`) does not replace it.

The drawn pages need the renderer the other apps use (GPU renderer or mgu-render). Without it every setting is in the plain menu.

## If Android Auto does not open

1. The app → **Settings → Android Auto → Open Android Auto**. The line above says what the car answered.
2. If it refused: **Show me its screen**, then open Android Auto by hand within a minute and leave it in front for 5 seconds.
   The app remembers that screen and opens it by its number.
3. Still nothing: **Settings → Log → To your phone (QR)**, take a photo of the pages and send them in an issue.

## If the track does not change

1. The page "Buttons" should say "The button service works". If not, install iDrive Buttons AA service and restart the car.
2. Press ▷ on the steering wheel once: the service remembers what that key looks like to the car and repeats it from then on.
3. Still nothing: send the QR log. It says which ways were tried and whether the song changed (no names of songs).

## If something is in the way

- **All buttons as BMW's**: the button at the top of the page "Buttons" (press twice), or hold **MENU for 25 seconds**.
- The gestures have a switch of their own on the page "Touchpad". While you turn or press the knob there are none.
- Letters with the finger: while BMW or DeX Drive uses the pad the gestures should be silent. The X3 G01 does not tell, so a
  swipe while writing may count.
- The service is loaded with BMW's screen. If the screen fails to start twice in a row, it switches itself off.

## What is checked and what is not

| Checked on a PC | Only the car will tell |
|---|---|
| Buttons, holds, joystick, gestures, volume, tracks on a made-up car (`test/idrive_buttons_aa/unit.js`), on Node 8 too | Whether the car opens Android Auto for the app: it takes the screens' names from the car's own description |
| A track by the steering wheel's key, then by a command to the player, then by the phone over Bluetooth: until the song changes | Whether the wheel's key pressed by the service changes the track. Android Auto takes the player's command and does not act on it (log of 2 Jan 2027) |
| The radio: choosing the source and its screen, on a made-up car | Whether the car lists its sources. If not, only BMW's media screen opens |
| The service: hides a press, OPTION's too, passes the rest; works beside the original's (`buttongate_test.js`) | |
| The pages in Ukrainian and English (`pages.js`) | |

Working in the car already (X3 G01, 2 Jan 2027): opening Android Auto, the volume, the gestures, the OPTION button.

## How it works

- Buttons and joystick are read from `FrontCCU`, the finger from `ControllerElements.ZBETouchFrontSide`. The pad gives places only
  in touch mode, so the app turns that on (`ccsControlTouchCCU`) and gives it back when the gestures are off.
- Android Auto: the method `requestProjectedUi` of `AndroidAutoProjectedManager`; the second way is the screen's number.
- Track: the service repeats the message of the steering wheel's ▷ ◁ key inside BMW's screen
  (`SteeringWheelPushButton.statusSearchSwitch1`). Then `MediaPlayer.sendButtonEvent` of Android Auto's player and of the Bluetooth
  one. The way that worked is remembered.
- Radio: `MediaSource.selectSource` with the tuner that played last, then BMW's media screen.
- Volume: the audio manager's `volumeStep`, one step at a time, as the volume knob.
- The service `sugar-buttongate` (`native/idrive_buttons_aa`) is shakhid's `nav-buttongate` 0.2.7 with OPTION, the track keys and folders of its
  own, so it can stand beside the original.

[What's new](CHANGELOG.en.md)
