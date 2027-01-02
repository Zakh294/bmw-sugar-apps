# iDrive Buttons AA: what's new

[Українська](CHANGELOG.md)

## 0.2.1 (2 Jan 2027)
- The knob's touchpad after the car has slept: it could switch itself off without a word, and the swipes were gone until iDrive
  started again. Now the app turns it on again when the car wakes, and when Android Auto comes in front after the pad was silent for
  long. Found by shakhid (iDrive Buttons 0.4.1). Not tried in the car yet.
- The service is the same, 1.1.0.

## 0.2.0 (2 Jan 2027)
- Tracks in Android Auto: the service changes them, as the steering wheel's ▷ ◁ keys do. Android Auto takes the command 0.1.0
  sent but does not act on it. If the song has not changed, the app tries other ways and remembers the one that worked.
- A double tap with Android Auto in front turns the radio on, one more brings Android Auto and its sound back. What the second one
  opens is set on the page "Touchpad".
- A new action, "Radio", for buttons, the joystick and gestures.
- The sensitivity of the swipes: a slider from 0 to 100 % in place of three positions. The old choice is carried over.
- iDrive Buttons AA service 1.1.0: update it with the app and restart the car.

## 0.1.0 (2 Jan 2027)
- The first version, a fork of shakhid's iDrive Buttons 0.3.0. Not tried in a car yet.
- Android Auto on any button, the joystick or a gesture.
- The OPTION button: pressed and held.
- Gestures on the knob's touchpad: four swipes and a double tap, the volume too.
- iDrive Buttons AA service 1.0.0.
