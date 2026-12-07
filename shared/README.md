# /shared: berichtcontract + Penta-plattegrond

Enige bron van waarheid voor alle lagen (drones, backend, viewer, app).

| Bestand | Wat |
|---|---|
| `map.json` | Howest The Penta, gelijkvloers, als grid. **Ground truth voor de simulatie.** |
| `schemas/*.json` | JSON Schema (draft 2020-12) per bericht |
| `samples/*.json` | 1 geldig voorbeeld per bericht, bruikbaar als test-fixture |
| `tools/generate_penta_map.py` | Genereert `map.json` en print de ASCII preview (enkel stdlib) |
| `tools/validate.py` | Valideert `map.json` en `samples/` tegen de schemas |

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

Grid 84×81 cellen van 0,5 m (≈ 42 × 40 m). `1`-`4` = lokalen, `L` = lab, `o` = dock (wandconsole, z = 2,2 m).

```

                    ====================EEEE====================
                  =#=#==================EEEE====================#=
                ==#..##.....................................###..#=#
               =#.....##....................................##.....#=
               #......###..................................##......=#
              ==.......##..................................##.......==
              #.........##................................##........=#
             #=.........##................................##.........=
             =#..........##..............................##..........#=
             =...........##.............................##...........==
            =#............##............................##............#
            #=.............##..........................##.............=#
            =..............##..........................##.............#=
            #...............##........................##...............#
           ==...............##........................##...............==
           =.................##......................##................#=
           =.................##.....................##..................=
          ==................###......................###................==
          #.................####....................####................##
          =................##............o.............#.................=
         ==................##..........................##................==
         #................4#...........................##..............1.##
         =................##............................#.................=
        ==................##............................##................==
        ##................#.............................##................#=
        =................##..............................#.................#
       ==................DD..............................DD................==
       =#................Do.............................oDD................#=
       #.................#................................#.................#
      ==................##................................##................==
      =#................#.................................##................#=
      #.................#..............######..............#.................#
     ==................##..............######..............##................==
     ##................#...............######..............##................##
     #.................#...............######...............#.................#
    ==##################...............######...............##################=
    ###################................######...............####################
    =.................#................######................#.................=
   ==................##................######................##................=
   ##................##................######................##................##
   =.................#.................######.................#.................=
  ##................##........................................##................#
  ==................##........................................##................==
  #.................##........................................##.................#
 ==..................##......................................##..................=
 #=...................##Do...............................o.D##...................##
 ==.....................DD................................DD.....................==
 #=......................##.............................###......................=#
 =#.......................###..........................###.......................#=
 #=.....................3...##........................##.2.......................=
  #..........................##.....................###.........................##
  ==.........................##....................##...........................==
   #=........................#....................##..........................==#
    ##=.....................##....##............#####........................=#=
      ##...................##.....###..........##..##.......................#=
       =#=.................##....##.##.......###....##....................##=
        ==#...............##.....#...###....###.....###..................#=
          =#..............#.....##.....#D..D#........##.................#=
           ==#...........##....##.......DDDD..........##..............#==
            ==#..........#.....##........D............##.............#=
              =#........##....##.......................##..........=#=
               =#=.....##.....#........................##.........===
                 ==....##....##.........................##.......#=
                  =#=.##.....#...........................##....=#=
                   =#=#.....##...........................##...=#
                     ##....##.............................##.=#
                      EEE..##............................L##==
                       EEE##..............................==
                         E#.............................==#
                          #=#..........................#=#
                            =#........................#=
                             ===....................==#
                              #=#..................#=
                                =#................==
                                 #=#............#=#
                                  ==#..........=#
                                    #=.......#=#
                                     =#====#=#=
                                       ====#=
```

| id | naam | ± m² | rol in demo |
|---|---|---|---|
| `room1` | Lokaal 1 (NO) | 114 | |
| `room2` | Lokaal 2 (ZO) | 121 | |
| `lab` | Lab (parkzijde, Z) | 110 | brand start hier |
| `room3` | Lokaal 3 (ZW) | 111 | persoon vast |
| `room4` | Lokaal 4 (NW) | 114 | |

- Ring van lokalen (8,5 m diep) rond een gang van 2 m, met in het midden een centrale hal met trapgat (3 × 5 m, als muur).
- Inkomhal aan de noordkant, open naar gang en hal.
- Uitgangen (`exits`, 1 middencel per uitgang): hoofdingang noord (Sint-Martens-Latemlaan), nooduitgang zuidwest via een gang van 2 m tussen lab en Lokaal 3 (parkzijde). Brand in het lab maakt die nooduitgang gevaarlijk, waardoor de escortroute omspringt naar de hoofdingang.
- 5 docks op de wand aan de gangkant: inkomhal, en bij de deuren van Lokaal 1, 2, 3, 4.

## Aannames

Er is geen publiek grondplan van The Penta. Alles hieronder is een aanname, te checken met Google Maps / Street View of ter plaatse.

- Afmetingen: regelmatige vijfhoek met afgeronde hoeken (r = 4 m), inradius 18 m, dus ≈ 42 × 40 m. Echte maten niet gemeten.
- Oriëntatie: platte gevel met hoofdingang op het noorden (Sint-Martens-Latemlaan), punt naar het zuiden (park). Exacte draaiing van het gebouw is niet gecontroleerd.
- Enkel het gelijkvloers, als 1 verdieping. Echte indeling, lokaalnamen en lokaalnummers zijn verzonnen (Lokaal 1-4, Lab).
- Centrale hal met trap in het midden; ramen als patroon langs de hele glasgevel.
- Nooduitgang aan de parkzijde: positie aangenomen.
- Docks op een wandconsole op 2,2 m (Crazyflie kan niet aan een plafond docken).
- Sensoren in `state.drones[].sensors` (temperatuur, CO) en hazards zijn gesimuleerd: een Crazyflie heeft die sensoren niet.

## Bronnen

- Howest, The Penta (campus Kortrijk Weide): https://www.howest.be/nl/campussen/kortrijk/weide/the-penta
- Google Maps satelliet + Street View (footprint, gevel en ingangen nog te controleren).

## Opmerkingen voor de andere lagen

- `knownCells` kan na volledige mapping ± 6 500 getallen zijn (± 28 kB per state, 10 Hz). Prima op localhost/LAN. Wordt het te zwaar: na `approve_map` enkel `coverage` sturen en `knownCells` leeg laten, of enkel de nieuwe cellen.
- `drone_cmd.args`: welke velden verplicht zijn hangt af van `cmd` (zie schema): `takeoff` height+duration, `go_to` x+y+z+duration, `land` duration, `set_led` rgb, `stop` niets.
- `command`: `cell` verplicht bij `ignite`, `droneId` verplicht bij `cut_link`.
