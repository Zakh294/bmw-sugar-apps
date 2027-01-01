# SpeedCam — what's new

A short note on every version. The app's page in the MGU Store shows the same for the current version.
[Українська](CHANGELOG.md)

## 0.7.0 (2027-01-01)
- Ukraine: warns only for a camera on the road you are driving, and keeps quiet about the next or a crossing street. It
  warns round a bend too, and the distance is measured along the road. The roads to 476 of the 496 cameras come from
  OpenStreetMap; 20 new cameras whose place in a town is known only roughly keep the earlier way. Setting: "Only cameras
  on my road (Ukraine)".
- In a model (18,500 km of road round every camera) missed cameras went from 5.0 % to 0.6 %, warnings for a camera on
  another road from 21.8 % to 10.9 %. That is a calculation on a computer, not yet checked in the car.
- The distance counts down smoothly between the GPS fixes, and goes on by the car's speed without GPS (a tunnel).
- Sound: the alarm at once when you are already far over the limit, and again where braking has to begin. A second
  camera right after the first makes no new sound. New setting "When to chime". The sound itself starts about 1.5 s
  sooner (found by RomanZubriychuk/idrive7-speedcam).
- The app asks the MGU Store for internet and looks names up through its uplink, so that the monthly database update
  should work in the car itself.

## 0.6.3 (2026-12-31)
- Ukraine: the 70 cameras that start on 31 December 2026 (496 in all). The police have not published coordinates yet, so
  the places are computed from the published addresses and kilometres on OpenStreetMap roads: 47 of 70 with an expected
  error up to 250 m, the rest up to 1 km. Once a camera is in the police table, the monthly update uses the official row.
- The limit of most new highway cameras is not published: the sign shows "?".

## 0.6.1 (2026-11-26)
- "HUD style" → "Camera and distance only": the projection shows a blinking camera in a red ring and the distance,
  without the speed and the limit sign (BMW's panel shows them). Over the limit the distance turns amber / red. The
  cluster and the map keep the chosen "Warning style".

## 0.6.0 (2026-11-23)
- "Warning style" setting: Classic (as before, the default), BMW (a countdown ring round the sign, thin white type,
  red that breathes over the limit), Minimal (the sign and the distance).
- BMW and Minimal: smaller and dimmer while the camera is more than 6 s away; full size nearer or over the limit.
- "Test", parked, goes through every step: quiet, near, over, well over.
- The camera databases screen no longer vanishes behind the main page after a second.

## 0.5.2 (2026-11-22)
- HUD: "Car speed on the HUD" can be switched off (BMW's panel shows it already); the warning then is compact: the
  sign, the camera, the distance and the bar.
- HUD: "Height on the HUD" moves the warning up or down to the level of BMW's panel.
- HUD: "Limit sign on the HUD": our sign hides while the car shows the same limit. The sign-recognition signal is
  searched for when the Store builds the app; the "CAR'S LIMIT" row on the page shows what was found.
- The Store shows what is new in the version (8 languages).

## 0.5.1 (2026-11-22)
- "No GPS signal (garage, tunnel?)" instead of "waiting for the navigation" once a position was there and went away.
- Roughly how many cars run the app: the monthly database index as a release with a download count.

## 0.5.0 (2026-11-21)
- Europe and the USA (OpenStreetMap), 8 languages, the language chosen by the country.
- The law: off in Germany, Switzerland and others, zones only in France.
- Databases chosen by country and state, updated once a month. Public documentation.

## 0.4.0 (2026-11-21)
- A chime through BMW's media player, 5 sounds, an alarm when over the limit.

## 0.3.x (2026-11-21)
- "Only when I'm over the limit", size, HUD brightness, dimmer at night, sound diagnostics.

## 0.2.0 (2026-11-19)
- The warning inside the Waze / Google map on the cluster.

## 0.1 (2026-11-18)
- First version: offline warnings for Ukraine's cameras on the HUD and the cluster.
