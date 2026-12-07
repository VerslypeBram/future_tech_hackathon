# /shared: berichtcontract + Penta-plattegrond

Enige bron van waarheid voor alle lagen (drones, backend, viewer, app).

| Bestand | Wat |
|---|---|
| `map.json` | Howest The Penta, gelijkvloers, als grid, overgetrokken van het echte evacuatieplan. **Ground truth voor de simulatie.** |
| `floors/*.json` | De andere verdiepingen (-1, 1, 2, 3) in hetzelfde formaat, enkel voor de viewer |
| `schemas/*.json` | JSON Schema (draft 2020-12) per bericht |
| `samples/*.json` | 1 geldig voorbeeld per bericht, bruikbaar als test-fixture |
| `tools/trace-floorplan/` | Hoe `map.json` en `floors/` uit de evacuatieplannen getrokken zijn |
| `tools/make_samples.py` | Bouwt de samples die naar de map verwijzen (state, command, alert, drone_cmd, telemetry) opnieuw op voor `map.json` |
| `tools/generate_penta_map.py` | Oude gegenereerde vijfhoek. **Niet meer draaien:** overschrijft `map.json` |
| `tools/validate.py` | Valideert `map.json`, `floors/` en `samples/` tegen de schemas |

> `map.json` bestaat in het echt niet: de drones scannen het gebouw. Backend en dronesimulatie gebruiken het als het echte gebouw.
> Viewer en app tonen **enkel** wat gescand is (`state.knownCells`, hazards/persons met `discovered: true`), nooit de volledige map vooraf.

## Valideren

```powershell
# PowerShell, vanuit de repo-root
pip install jsonschema
python shared/tools/validate.py
```

Alternatief met Node: `npx ajv-cli validate --spec=draft2020 -s shared/schemas/state.json -d shared/samples/state.json`

Map opnieuw genereren (na aanpassing van de parameters bovenaan het script):

```powershell
python shared/tools/generate_penta_map.py
```

## Eenheden en assen

- Meter. `x` = oost, `y` = noord (vloervlak), `z` = hoogte. Graden voor `yaw`.
- Cel `(cx, cy)` heeft middelpunt `((cx+0.5)*cellSize, (cy+0.5)*cellSize)`. `cells` is row-major: `index = cy*width + cx`.
- three.js: wereld `(x, y, z)` wordt three `(x, z, -y)`.

## Kanalen

| Bericht | Richting | Kanaal | Frequentie |
|---|---|---|---|
| `map` | backend → viewer/app | SignalR `/hub`, `Map(map)` | 1x bij connect |
| `state` | backend → viewer/app | SignalR `/hub`, `State(state)` | 10 Hz |
| `alert` | backend → viewer/app | SignalR `/hub`, `Alert(alert)` | bij event |
| `command` | viewer/app → backend | SignalR `/hub`, `Command(cmd)` | bij klik |
| `drone_cmd` | backend → drones | WebSocket `/drones` | bij opdracht |
| `heartbeat` | backend → drones | WebSocket `/drones` | ≥ 2 Hz (2 s niets = auto-land) |
| `hello` | drones → backend | WebSocket `/drones` | 1x |
| `telemetry` | drones → backend | WebSocket `/drones` | 20 Hz per drone |

Backend: `http://0.0.0.0:5000`. Op `/drones` heeft elk bericht een `type`-veld.

## Celwaarden

| Waarde | Betekenis | ASCII |
|---|---|---|
| 0 | vloer | `.` |
| 1 | muur (ook trapgat) | `#` |
| 2 | deur | `D` |
| 3 | raam (glasgevel) | `=` |
| 4 | uitgang | `E` |
| 5 | **buiten het gebouw** (niet beloopbaar, niet renderen) | spatie |

`5` is nieuw t.o.v. het contract in de issues: de vijfhoek past niet in een rechthoek, dus de hoeken van het grid liggen buiten. Behandel 5 overal als niet-beloopbaar en teken het niet. (Backend `CellType` moet `Outside = 5` krijgen.)

## The Penta (gelijkvloers), noord boven

Grid 123×90 cellen van 0,5 m (≈ 61,5 × 45 m), overgetrokken van het officiële evacuatieplan P.0. Cijfers = Lokaal n, `o` = dock (wandconsole, z = 2,2 m), `=` = glasgevel, `E` = nooduitgang, spatie = buiten.

```




                                                                                      ===============
                                                                ======    =============########.##.#===
                                                              ===EEEE======##########................#==
                                                  =============........D...#......#####...............#=
                                      =============############.......D...........###.##...............==
                          =============############....####.#...#....#............#...##...............#==
              =============########.......##.....##....##.#####.##...#............#...##...............##=
       ========########......#..#..........#.....##....##.#.#.#.##...#............#....#.................==
      ==####.................#.............#......##....##########...#............##.....................#=
     ==......................#.............#......##....##########...#............##......................==
    ==.......................#.............##.....DD....##########...#............##......................#=
   ==........................#.............##.....DD....##########...#.............#...........4...........==
   =#........................#.............##.....##....##########...#......3......#.......................#=
   =#........................##............##.....##....######.......##............#........................==
   =#........................##.............#...####....######.......##............#........................#==
   =#........................##.............##..#.##....DD...........##............#...#..##................##=
   =#.........................#......2......#...#.#####.DD.......#...##............#...##.##.................#==
   =##...........1............#.............#....###...###########....#............######....................##=
   =##........................#.............#....###...####......##...#............#........................###==
   =#.........................#.............#....###...###.......##...#............#.....................####..#=
   =#.........................#.............#..#####...###.......##...#............##........##......######.....==
   =#.........................#.............##.##..#...###........#...#............##......##############.......#=
   ==.........................#.............##.##..#...###........#...#...#..###########DD#########..............==
    =.........................#.............##..#..#..####....##################............##...................#=
    =.........................#.............##..#..#.######DD########........................##..................#==
    =.........................##.##.......DD##D#####D#####....................................#...................#==
    =#.................#..D..#############..##o................................................D...................#=
    =#...........#######D..#######.............................................................#...................#=
    =#################................................................##.......................##.........5.........==
    =====#.............................................................##......................###..................#=
        =#....................................##########................#.....................##.#..................#=
        =#....o.........................................................##...................##..##.................#=
        =#.......................########################................#.................###....##................==
        =#.......................########################................##...............###......##..............#=
        ==.......................########################.................#..............##.........##...........##==
         =.......................########################................######.........##...........##..........#==
         =.......................########################...............########.......##.............##........#==
         =.....#.................########################..............#########......##...............##......#==
         =....##.................########################.............##########.....##.................D.....#==
        ==.......................########################............##########....###..................##...===
        =E.......................########################...........##########.....###...................##.==
        =E.......................########################.........###########.....D#.##...................#==
        =E.......................########################........##########.....##....##.................#==
        =E.......................########################.......##########.....##......##...............#==
        =E=......................########################......##########.....##........##............##==
        ===......................########################.....#########......##.........##............#==
          =......................########################....#########.....###...........##..........===
          =.............##.......########################...########......###.............##........==
          =#...##.......##.......########################.#########.....o####..............##.....#==
          =#...##................#################################......##..................##...#==
          =#.....................################################......###...................##.#==
          =#.....................###############################......D###.........8..........##==
      =====#.........................................##########......DD..##...................#==
      =######......................................###########......###...##.................#==
      =#...######.................................###########.....###......##...............===
      =#.......#####.............................##########......###........##............#==
      =#..........##D..........................###########......##...........##..........#==
      =#................D##....................##########......##.............##........#==
      ==.................######................#########......##...............##.....##==
       =#...............##....#####............########......###................#.....#==
       =#...............#.........####..........###.........##..................##...#==
       =................#.........#####...................###....................##.===
       =#...............#.........#...#....##.............##...........7..........#==
       =#.........##...D#........##..##....##...##.......D###....................#==
       =#.......6.#....D.........##..##....##...#####..##...##.................##==
       =#.........#....#####.....#...#....###...########.....##................#==
       =#........##....#..#####..#...#....###############.....##..............#==
       =#........#######....#######.##.......###########.......##............#==
       ==...........######..#....####...........#######.........##..........===
        =...............#####.......#...............##...........##........==
        =#................##........#.........##....#.............##....##==
        ==#...............#........##....#....##....#.............##....#==
         ==#..............#........#....##....#....##..............##..#==
          ===#...........##........#....#############...............###==
            ===##........##.......##D...############......9..........#==
              =====###...#........##..D.############................#==
                  =====###........#.D..#############..............#===
                      ====###.##.D#D..D#############.............#==
                         =====##D..D......#.#######.............#==
                             =====..DD....####.####............#==
                                 =EEEEE....#####.##...........#==
                                 ====#E==####....#...........#==
                                     ========###.#.........##==
                                            ====###........===
                                               =####==#.#===
                                               =...=  ===  =
```

### Optionele velden (enkel voor de viewer)

Het schema laat deze velden toe; backend en drones mogen ze negeren. Het grid blijft de waarheid voor lopen en vliegen.

- `name`, `floor`: naam en verdieping (0 = gelijkvloers).
- `originX`, `originY`: waar cel (0,0) van deze verdieping ligt in gebouwmeters (0 voor het gelijkvloers), om verdiepingen te stapelen.
- `walls`: binnenmuren als rechte lijnen `[x1, y1, x2, y2]` in meter, zodat de viewer dunne muren tekent in plaats van blokjes.
- `outline`: de gevel als polygoon in meter (tegen de klok in).
- `stairs`: trappen om als treden te tekenen (de houten zittrap in het atrium, de trap naar -1).
- `rooms[].void`: op de bovenverdiepingen is het atrium open (geen vloer).

## Fouten (fault modes, #38)

Alle nieuwe velden zijn optioneel: bestaande berichten blijven geldig. Voorbeeld: `samples/state_faults.json`.

| Waar | Nieuw |
|---|---|
| `state.drones[].mode` | `EMERGENCY_LANDING` (landt zelf door fout, link of batterij), `FAULT` (aan de grond of hover, neemt geen taken aan), `CRASHED` (gevallen, uit de missie tot `reset`) |
| `state.drones[].faults` | `string[]`, bv. `motor_m2`, `ranger_front`, `flow`, `temp_sensor`, `battery`. Leeg of afwezig = gezond |
| `state.drones[].lastSeenMs` | ms sinds de laatste telemetry van deze drone |
| `state.persons[].status` | `UNRESPONSIVE`: gevonden, maar volgt de escorte niet |
| `telemetry.faults` | `string[]`: fouten die de drone zelf detecteert (zelfde strings als in `state`) |
| `telemetry.ranger.*`, `telemetry.flowZ` | `null` als die sensor stuk is |
| `command` | `{ "type": "inject_fault", "droneId": "cf1", "fault": "motor" }`, `fault` = `motor`, `ranger`, `flow`, `temp_sensor`, `battery_drain` of `battery_empty` (voor de jury en tests) |
| `drone_cmd` | `{ "cmd": "inject_fault", "args": { "fault": "motor" } }` (backend naar drone) |
| `alert.code` | `DRONE_FAULT`, `DRONE_LOST`, `NO_SAFE_EXIT`, `COMMAND_REJECTED`: clients reageren hierop zonder de tekst te parsen |

## Aannames

- Bron: de officiële evacuatieplannen van The Penta (niveau -1 tot 3). Die plannen staan niet in de repo.
- Schaal geschat uit deurbreedtes (± 1 m), dus maten kunnen ± 10 % afwijken.
- Het plan heeft geen lokaalnummers: de namen zijn verzonnen (Lokaal 1-9, Ruimte n). Gang = groene vluchtroute op het plan.
- Atrium / Marktplaats: de houten zittrap (evenwijdig met de hoofdingang aan de westgevel) en de diagonale trap naar -1 zijn muur in het grid (niet beloopbaar, drones vliegen erlangs).
- Twee deuren toegevoegd waar het plan te vaag was, zodat elke ruimte bereikbaar is vanaf een uitgang.
- Docks op een wandconsole op 2,2 m (Crazyflie kan niet aan een plafond docken).
- Sensoren in `state.drones[].sensors` (temperatuur, CO) en hazards zijn gesimuleerd: een Crazyflie heeft die sensoren niet.
- Op `floors/` staan de trappenhuizen als `exits` (die leiden naar beneden).

## Bronnen

- Howest, The Penta (campus Kortrijk Weide): https://www.howest.be/nl/campussen/kortrijk/weide/the-penta
- Google Maps satelliet + Street View (footprint, gevel en ingangen nog te controleren).

## Opmerkingen voor de andere lagen

- `knownCells` kan na volledige mapping ± 7 000 getallen zijn (± 30 kB per state, 10 Hz). Prima op localhost/LAN. Wordt het te zwaar: na `approve_map` enkel `coverage` sturen en `knownCells` leeg laten, of enkel de nieuwe cellen.
- `drone_cmd.args`: welke velden verplicht zijn hangt af van `cmd` (zie schema): `takeoff` height+duration, `go_to` x+y+z+duration, `land` duration, `set_led` rgb, `stop` niets.
- `command`: `cell` verplicht bij `ignite`, `droneId` verplicht bij `cut_link`.
