# digitalBitmask

Read the 8-bit digital binary line pattern in a single hardware I²C transaction (`~0.9 ms` / `~1100 Hz`).

```sig
sensors.octoliner4.digitalBitmask()
```

Uses the STM32 `DIGITAL_READ` command to fetch all 8 sensors at once (`1` = black/line, `0` = white/background). Bit `7` corresponds to channel `0` (far right) and bit `0` corresponds to channel `7` (far left). Tune the switching threshold for your sensor mounting height using `setSensitivity`.

## Returns

* a number from `0` to `255` representing the 8-sensor binary pattern.

## Example

Check for an intersection (`255`) at full speed:

```blocks
sensors.octoliner4.setSensitivity(208)
forever(function () {
    if (sensors.octoliner4.digitalBitmask() == 255) {
        brick.setStatusLight(StatusLight.Orange)
    } else {
        brick.setStatusLight(StatusLight.Green)
    }
})
```

## See Also

[linePosition](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/line-position),
[readBitmask](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/read-bitmask),
[setSensitivity](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-sensitivity)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
