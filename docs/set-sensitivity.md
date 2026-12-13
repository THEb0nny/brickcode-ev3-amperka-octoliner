# setSensitivity

Set the sensitivity of the 8 IR phototransistors on the Octoliner sensor (`0` to `255`, default `208`).

```sig
sensors.octoliner4.setSensitivity(208)
```

Effective values are typically in the range `190` to `255`:
* Use a **lower** sensitivity when the Octoliner is mounted close to the surface.
* Use a **higher** sensitivity when the Octoliner is mounted higher above the surface.

In `OctolinerMode.Digital`, `setSensitivity` also directly adjusts the black/white switching threshold of the STM32 digital inputs.

## Parameters

* **value**: sensitivity level from `0` to `255` (default `208`).

## Example

Configure sensitivity before starting the line-following loop:

```blocks
sensors.octoliner4.setSensitivity(215)
forever(function () {
    brick.showValue("pos", sensors.octoliner4.linePosition(OctolinerMode.Digital), 1)
})
```

## See Also

[linePosition](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/line-position),
[setIRLight](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-ir-light)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
