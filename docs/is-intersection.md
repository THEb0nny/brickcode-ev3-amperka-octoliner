# isIntersection

Check whether all 8 Octoliner sensors detect black (an intersection or cross line).

```sig
sensors.octoliner4.isIntersection()
```

Reads all 8 analog channels (`~8 ms` / `~125 Hz`) and returns `true` when the 8-bit line mask equals `255` (`0xFF`).

## Returns

* `true` if all 8 channels see dark surface, `false` otherwise.

## Example

Play a beep when the robot crosses an intersection:

```blocks
forever(function () {
    if (sensors.octoliner4.isIntersection()) {
        music.playSoundEffect(sounds.systemGeneralAlert)
    }
})
```

## See Also

[isOnLine](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/is-on-line),
[readBitmask](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/read-bitmask)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
