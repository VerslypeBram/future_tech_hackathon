# Trace a floor plan into a `map` grid

How `shared/map.json` (the ground floor) was made from the Penta evacuation plan for level +0 (`KWE.P.0_Evacuatieplan.pdf`, not in the repo). The scripts are rough and tuned to that plan, but they're a starting point for the other floors.

Needs Python 3 with `numpy` and `pillow`. Run everything from one working folder.

1. Render and crop (macOS): `sips -s format png -Z 6000 P0.pdf --out P0_hi.png`, then `sips -r 270 P0_hi.png --out P0_rot.png` (plan upright), then crop the building out of it to `P0_crop.png`. For P.0 that was the box (2150, 430, 5720, 3150).
2. `python step1.py P0_crop.png`: per 0.5 m cell (29 px, because a door leaf is about 58 px = 1 m), it counts black pixels (walls) and checks the plan colours (green escape route, stairwell green, blue lift).
3. `T=15 python step2.py`: wall threshold, building footprint (flood fill from outside).
4. `python step3.py`: facade ring, obstacles (the atrium seating stair and the diagonal stair are hard-coded as blocked), room segmentation. The green escape route becomes the corridor.
5. `python gray.py`: counts grey pixels (door leaves) per cell, which `step5.py` uses.
6. `python step4.py out.json`: cell types, exits (positions hard-coded per plan), doors, rooms and docks.
7. `python step5.py out.json`: adds a door wherever a room has no way out, at the most door-like spot.
8. `python flip.py out.json`: mirrors the rows so north is up in world coordinates.
9. `python stairs.py out.json`: adds the optional `stairs` list (the seating stair and the stair down), which the viewer draws as steps.

Check the result by rendering it in the viewer (`?mock=1`). Things to fix by hand show up as rooms merged through a missed glass wall (add it to `extra` in `step4.py`) or exits that end up behind an inner wall.

## Other floors

`trace.py` does all of the above in one go for levels -1, 1, 2 and 3, and also lines each floor up with P.0. It finds the lift and the top stairwell on both plans, works out the scale from them, and writes `originX`/`originY` so the floors stack in the right place. On upper floors the open space in the middle that doesn't touch the facade becomes an atrium room with `"void": true`. Those floors have no docks; their stairwells are listed as `exits`.

```
python trace.py P1_rot.png 2160 450 5250 3080 1 "Penta P.1" ../../floors/penta-p1.json
python trace.py P2_rot.png 2160 450 5250 3080 2 "Penta P.2" ../../floors/penta-p2.json
python trace.py P3_rot.png 2160 450 5250 3080 3 "Penta P.3" ../../floors/penta-p3.json
python trace.py Pm1_rot.png 1020 610 5690 3240 -1 "Penta P.-1" ../../floors/penta-p-1.json
```

It expects `../plans/P0_rot.png` for the P.0 landmarks.

## Clean walls and facade

`vectorize.py` reads the plan image again and writes the optional `walls` (straight wall lines in meters) and `outline` (facade polygon) into a map file, so the viewer can draw thin continuous walls and a smooth facade. It skips stairs, stair hatching and the atrium voids, snaps and merges wall ends, and drops short loose bits. The grid isn't touched.

```
python vectorize.py P0_rot.png 2150 430 5720 3060 ../../map.json p0
python vectorize.py P1_rot.png 2160 450 5250 3080 ../../floors/penta-p1.json x
python vectorize.py Pm1_rot.png 1020 610 5690 3240 ../../floors/penta-p-1.json x '[[15.3,30.2,33,42.6]]'
```

The last argument is optional: extra boxes `[x0, y0, x1, y1]` (floor meters) to leave out, for hatching it doesn't catch on its own.

## Into the shared contract

After tracing or vectorizing, run these from the repo root:

```
python shared/tools/trace-floorplan/to_contract.py shared/map.json shared/floors/*.json
python shared/tools/make_samples.py
python shared/tools/validate.py
```

`to_contract.py` turns the outside into cell 5 and the facade walls into windows (3), and writes one grid row per line. `make_samples.py` points the samples at the new map.
