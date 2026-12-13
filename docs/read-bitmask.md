# readBitmask

Read an 8-bit binary pattern representing the line under the Octoliner using all 8 analog channels with an automatic dynamic threshold.

```sig
sensors.octoliner4.readBitmask()
```

Reads all 8 12-bit ADC channels (`~8 ms` / `~125 Hz`), computes the midpoint threshold `(min + max) / 2`, and encodes each sensor as `1` (black/line) or `0` (white/background). Bit `7` corresponds to channel `0` (far right) and bit `0` corresponds to channel `7` (far left).

## Returns

* a number from `0` to `255` representing the 8-sensor binary pattern.

## Example

Display the 8-bit binary pattern on the EV3 screen:

```blocks
forever(function () {
    let mask = sensors.octoliner4.readBitmask()
    brick.showValue("mask", mask, 1)
})
```

## See Also

[digitalBitmask](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/digital-bitmask),
[linePosition](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/line-position)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
