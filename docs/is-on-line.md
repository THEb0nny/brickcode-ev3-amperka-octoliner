# isOnLine

Check whether at least one of the 8 Octoliner sensors detects a dark line.

```sig
sensors.octoliner4.isOnLine()
```

Reads all 8 analog channels (`~8 ms` / `~125 Hz`) and checks if the resulting binary mask is non-zero.

## Returns

* `true` if a line is detected under the sensor, `false` if all 8 sensors see white.

## Example

Stop the robot if it leaves the line:

```blocks
forever(function () {
    if (sensors.octoliner4.isOnLine()) {
        brick.setStatusLight(StatusLight.Green)
    } else {
        brick.setStatusLight(StatusLight.Red)
        motors.stopAll()
    }
})
```

## See Also

[linePosition](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/line-position),
[isIntersection](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/is-intersection)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
