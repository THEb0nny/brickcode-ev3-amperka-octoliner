# readChannel

Read the raw 12-bit analog reflection value (`0` to `4095`) from one of the 8 Octoliner channels.

```sig
sensors.octoliner4.readChannel(OctolinerChannel.Channel0)
```

Brighter (white) surfaces reflect more IR light and return values closer to `0`. Darker (black) surfaces reflect less IR light and return values closer to `4095`.

## Parameters

* **channel**: channel index from `Channel0` (far right) to `Channel7` (far left).

## Returns

* a number from `0` (bright white) to `4095` (dark black), or `-1` if the sensor did not respond.

## Example

Show the analog values of the two center channels on the EV3 screen:

```blocks
forever(function () {
    brick.showValue("ch3", sensors.octoliner4.readChannel(OctolinerChannel.Channel3), 1)
    brick.showValue("ch4", sensors.octoliner4.readChannel(OctolinerChannel.Channel4), 2)
})
```

## See Also

[linePosition](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/line-position),
[readBitmask](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/read-bitmask)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
