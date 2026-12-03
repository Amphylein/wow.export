# Metin2 Asset Export — experimental end-to-end development checkpoint

Diese Anleitung betrifft ausschließlich den Branch feature/amphycol-export.
Alle Änderungen bleiben in diesem Fork. AC_work, die originalen WoW-
Installationen, Ducky und produktive Metin2-Server werden nicht verändert.
Der Fork ist öffentlich; keine privaten Assets, SDKs oder AC_work-Dateien
hochladen. MIT-Lizenzhinweise und Rechte an Spielinhalten getrennt beachten.

## Entwickler- und Agent-Dokumentation

- [AGENTS.md](AGENTS.md) – verpflichtender Einstieg, Regeln und Arbeitsweise.
- [Architektur und Schnittstellen](docs/METIN2_ARCHITECTURE.md) – Dateimap, Koordinaten, Export, native Tools und Playtest.
- [Agent-Handoff und Abnahmematrix](docs/METIN2_AGENT_HANDOFF.md) – Reproduktion, offene Tests, Risiken und nächste Aufgaben.
- [Statusprotokoll](docs/METIN2_ASSET_STATUS.md) – bisheriger Entwicklungsstand.

## A1–A12 Status

| Phase | Implementierung | Abnahme |
|---|---|---|
| A1 M2 | Originale Collision-Vertices/Indices | synthetisch; reale WoW-Datei offen |
| A2 WMO | MOVT/MOVI/MOPY + versteckte Kollisionsgruppen | synthetisch; reale Gebäude offen |
| A3 Transformation | Gemeinsame Rotation, Faktor 90 (vorläufig), Pivot | synthetisch |
| A4 Kalibrierung | OBJ-Referenzmessung, Ziel/Quellhöhe | synthetisch |
| A5 Doodads | ausgewählte MODS/MODD/MODR-M2-Instanzen gebacken | synthetisch; echte Instanzen offen |
| A6 modern | MPY2/MOVX und 32-bit Viewer-Indices | Parser/Geometrie; reale moderne WMO offen |
| A7 Preview | offline HTML/WebGL2, Drahtgitter, X-Ray, Referenzkapsel | Browser-GUI offen |
| A8 Profile | benannte Konfigurationen (Save/Load/Delete) | synthetisch |
| A9 Batch | UI-Multiselektion + CLI Dry-Run/Exact import | native Ausführung offen |
| A10 GR2/DDS | externe Python-Raw-GR2- und texconv-Adapter, Readback | native Client-/DDS-Abnahme offen |
| A11 Playtest | C++-Adapter + echter GroundCharacterController, lokales HTML, optional statischer Avatar | native Build/GUI offen |
| A12 Stabilisierung | Tests, Fail-Closed, Dokumentation | keine Release-Freigabe |

Kein "fertig getestet" für nicht ausgeführte Gates. Insbesondere keine
garantierte 1:1-WoW-Gameplay-Semantik: AMPHYCOL-TriangleMesh verwendet
Ground|Blocker, WoW-Kamera-, Material-, BSP-, Flüssigkeits-, NPC- oder
Spielregeln werden nicht vollständig reproduziert. Der separate Raw-GR2-
Writer ist experimentell; Eigen-Reader-Readback ist kein echter Metin2-
Runtime-Test. Der Charakter im Offline-Playtest ist untexturiert und
optional ein statisches lokales OBJ, keine animierte Metin2-Figur.
Das echte Jolt-Verhalten kommt aus dem lokal gebauten AC_work-Stand.

## 1. Windows x64 Voraussetzungen

Git, Node.js (Upstream-CI 24.9.0), Bun (CI 1.3.5, mindestens 1.2),
Python 3, Visual Studio Build Tools mit C++ Desktop/Windows SDK und CMake.
NW.js 0.104.1 und native Add-on-Header werden vom Upstream-Build geladen.
Diese Befehle sind aus dem tatsächlichen Buildskript abgeleitet;
der Windows-Build wurde in der Autoren-Sitzung nicht ausgeführt.

PowerShell:
~~~powershell
git --version
node --version
bun --version
python --version
cmake --version
~~~

Falls Bun fehlt:
~~~powershell
winget install Oven-sh.Bun
~~~
PowerShell neu öffnen, dann:
~~~powershell
npm install -g node-gyp@latest
~~~

## 2. Fork laden und bauen

In einem neuen Ordner (nicht die Originalinstallation ersetzen):
~~~powershell
git clone --branch feature/amphycol-export https://github.com/Amphylein/wow.export.git
cd wow.export
bun install
$tests = Get-ChildItem .\tests\metin2-*.test.js | Select-Object -ExpandProperty FullName
node --test @tests
bun build.js win-x64
Start-Process ".\bin\win-x64\wow.export.exe"
~~~

Der komplette Ausgabeordner muss erhalten bleiben (NW.js, DLLs, Add-ons).
Die offiziellen Auto-Updates sind im Fork deaktiviert; aktualisiere per Git:
~~~powershell
git status
git pull --ff-only origin feature/amphycol-export
bun install
$tests = Get-ChildItem .\tests\metin2-*.test.js | Select-Object -ExpandProperty FullName
node --test @tests
bun build.js win-x64
~~~

## 3. Gemeinsame Physiktools bauen — einmal für Export und Playtest

Du brauchst einen lokalen AC_work-Checkout mit P3 oder neuer, inklusive
Jolt-Submodule. Der Adapter wurde gegen den Stand 3f8284eea5cf71f65ce7efb7866bf9006564b595
gelesen; neuere kompatible Stände sind möglich, aber nicht pauschal getestet.
Keinen Checkout von Codex überschreiben oder Branch wechseln. Setze den
Pfad zu deinem vorhandenen Checkout:

~~~powershell
$AC = "C:\DeinPfad\AC_work"
git -C $AC submodule update --init --recursive
cmake -S native -B build-metin2-tools -A x64 "-DM2PHYSICS_ROOT=$AC"
cmake --build build-metin2-tools --config Release --target Metin2AssetCollisionImport Metin2AssetPlaytest CollisionGeneratorTool AmphyColTool
Get-ChildItem .\build-metin2-tools -Recurse -Filter *.exe | Select-Object FullName
~~~

Die neuen Tools:
- m2-asset-collision-import.exe: schneller Exact-Import mit unveränderten
  Float32-Vertices/Indices, anschließend echter AMPHYCOL-Readback.
  Kein teurer paarweiser Oberflächenvergleich; gemeldete Nullwerte sind
  aus der exakten Array-Gleichheit abgeleitet. Ungetestete semantische
  Metriken sind null. Degenerate Quelltriangles werden gemeldet.
- m2-asset-playtest.exe: tatsächlicher Jolt-Offline-Controller.
- m2-collision-generator.exe: bestehender P3-Generator (Alternative).
- amphycol-converter.exe: offizieller Reader/MDATR-Konverter und Validator.

Die beiden ersten liegen bei Visual Studio typischerweise unter
build-metin2-tools\Release, die vorhandenen M2PhysicsLib-Tools unter
build-metin2-tools\m2physics\Release. Nutze die tatsächlich gefundenen Pfade.
Für zusätzliche validate-Prüfung beim Export den amphycol-converter.exe
NEBEN den ausgewählten Importer legen (nur deine lokale Kopie).
Der schnelle Importer macht auch ohne diese separate EXE bereits einen
internen Readback; der externe Validator bleibt eine zusätzliche Prüfung.

Beispiel:
~~~powershell
$generator = (Get-ChildItem .\build-metin2-tools -Recurse -Filter m2-asset-collision-import.exe | Select-Object -First 1).FullName
$validator = (Get-ChildItem .\build-metin2-tools -Recurse -Filter amphycol-converter.exe | Select-Object -First 1).FullName
Copy-Item $validator (Split-Path $generator)
$env:M2_AMPHYCOL_GENERATOR = $generator
~~~

Falls der neue native Build nicht klappt: Der bestehende
m2-collision-generator.exe ist für kleine Assets verwendbar, kann jedoch
bei großen Meshes wegen der Oberflächenprüfung sehr langsam werden.
Das ist kein Grund, Geometrie stillschweigend wegzulassen.

## 4. Optional: direkter GR2- und DDS-Export

GR2 verwendet den eigenständigen MIT-Writer von
https://github.com/Rasetsuu/blendergranny, nicht Blender selbst und keine
Granny-SDK-DLL. Getestete Schnittstelle per Quellcode: aec91bbd8e244d82277d1f5435dc20feff3086f9.
Dieser Writer erzeugt statisches unkomprimiertes 32LE-GR2. Der lokale
Python-Adapter übergibt die bereits transformierten OBJ-Vertices,
Normalen, UVs und Material-Texture-Referenzen direkt an die ExportScene-
Dataclasses. Anschließend wird die GR2-Geometrie wieder gelesen und die
orientierten Dreiecke exakt verglichen. Kein zweiter Skalierungsfaktor.

In einem separaten Ordner:
~~~powershell
git clone https://github.com/Rasetsuu/blendergranny.git
git -C blendergranny checkout aec91bbd8e244d82277d1f5435dc20feff3086f9
~~~
Den absoluten Ordnerpfad merken. Keine fremden Binärdateien im Fork.

DDS wird von Microsoft DirectXTex texconv erzeugt:
https://github.com/microsoft/DirectXTex/wiki/Texconv
~~~powershell
winget install Microsoft.DirectXTex.Texconv
~~~
Alternativ offizielle Texconv-Release-EXE verwenden. Das tatsächliche
Executable mit Get-Command texconv.exe finden oder aus dem Releaseordner
auswählen. Die neue Integration verwendet BC3/DXT5 (Alpha) oder
B8G8R8A8_UNORM (BGRA8), vollständige Mipchains und verifiziert Header,
Legacy-FourCC/Masken, Dimensionen und Payload-Länge. Keine BC7/DX10-DDS.
Original-PNGs bleiben erhalten. Die ursprüngliche Alpha-Semantik wird
nicht automatisch zu Metin2-Specular umgedeutet; Ducky Alpha Painter kann
anschließend zur künstlerischen Anpassung verwendet werden.

In Settings → Metin2 Static Asset Export:
- Convert exported PNG textures to legacy DDS: aktivieren.
- Normale Models-Optionen Textures UND Alpha aktivieren.
- Texconv-Pfad: vollständiger Pfad zu texconv.exe.
- Write raw static GR2: aktivieren.
- Python-Pfad: tatsächlicher python.exe-Pfad.
- BlenderGranny checkout root: absoluter Pfad zum geklonten Repo.
- Game texture prefix (optional): z.B. d:/ymir work/assets/wow.
  Dieser Pfad muss zu deiner späteren Packstruktur passen. Ohne Prefix
  verwendet die GR2 den DDS-Dateinamen; das ist nicht garantiert ein
  gültiger Metin2-Packpfad.
- Allow non-DDS: normalerweise ausgeschaltet lassen.

Die optionalen Adapter sind standardmäßig AUS, damit fehlende Programme
den einfachen OBJ/AMPHYCOL-Export nicht blockieren. Erst einzeln testen.
Die neue MTL referenziert bei aktivem DDS die neuen .dds-Dateien.
Native GR2 muss anschließend in Ducky UND im tatsächlichen Metin2-Client
geöffnet werden. Texturen und Materialbindungen separat kontrollieren.
GR2-Animationen, Skinning, PBR-Materialien und vollständige
Metin2-Pack-/Property-Dateien gehören nicht zum statischen Export.

## 5. Settings und Skalierung

Settings → Metin2 Static Asset Export (experimental):
- Enable Metin2 profile
- Scale: 90 (vorläufig). Native Quelleneinheiten → Zielzentimeter.
- Rotation XYZ: 0/0/0 als Startwert.
- Origin: Original, Bottom center, Center oder Custom (cm).
- Write AMPHYCOL: aktivieren, Generator-Pfad aus Abschnitt 3.
- Write offline 3D collision preview: aktivieren.
- Bake selected WMO M2 doodads: bei WMO gezielt aktivieren.

Der Upstream-Loader verwendet (x,z,-y). Das neue Profil führt die
Rotation zurück auf (x,y,z), wendet die zusätzliche X-, Y-, Z-Rotation
und denselben einheitlichen Faktor auf Modell und Kollision an. Der
Pivot wird anhand ausgewählter sichtbarer Geometrie (oder explizit)
berechnet und für beide Meshes identisch abgezogen.
Doodad-Instanzen werden vorher mit ihrer ursprünglichen MODD-
Translation, Quaternion und Skalierung in denselben Basisraum gebacken.
Die Originalkollision wird nicht unabhängig an ihre Bounding Box angepasst.

Faktor 90 ist ein vereinbarter vorläufiger Richtwert, keine Vermessung
deines echten GR2-Modells. Die Jolt-Kapsel im geprüften AC_work-Stand
ist 180 cm hoch und 70 cm breit. Eine externe WoW-Kopfvertex-Angabe von
2,02343 Einheiten ist nur ein Anhaltspunkt. Vergleich mit tatsächlichem
Metin2-GR2 ist bewusst aufgeschoben. Für später:
~~~powershell
node tools/measure-metin2-scale.js "C:\Export\HumanMale.obj" Y "C:\Export\warrior_novice.obj" Z
~~~
Das Werkzeug berechnet die Höhe max(up)-min(up) anhand referenzierter
Vertices. Ziel-OBJ muss die nativen Zentimeter behalten. Kein stiller
Meter-/Zentimeter- oder Blender-Faktor. Das Ergebnis in Settings mit
Apply reference scale übernehmen. Für jedes Spiel/Asset-Set den
einheitlichen Faktor anhand von Türen, Treppen und Figuren prüfen.

Named Profiles: Name eingeben → Save current as new profile. Auswahl
und Load übernehmen die Profilwerte. Delete entfernt nur das gespeicherte
Profil. Lokale EXE-Pfade werden absichtlich nicht in Profile kopiert.

## 6. Erster echter Export

1. Models-Tab, modernes M2-Steinmodell auswählen.
2. OBJ als Exportformat. Apply current animation pose ausschalten.
3. Alle Geosets für die erste Referenz aktivieren.
4. Metin2-Profil einschalten, Scale 90, Pivot Bottom center oder Original.
5. Texturen/Alpha aktivieren; zunächst GR2/DDS optional getrennt testen.
6. Export starten.

Beispielausgaben:
~~~text
rock.obj
rock.mtl
rock.metin2.obj
rock.metin2.mtl
rock.metin2.phys.obj
rock.metin2.amphycol
rock.metin2.collision.json
rock.metin2.generator.json
rock.metin2.preview.html
rock.metin2.gr2
rock.metin2.gr2.json
rock.metin2.tex_0000.dds
~~~
MTL, AMPHYCOL, GR2, DDS und Preview sind abhängig von den Einstellungen
und vorhandenen Daten. Keine originale Kollision: kein erfundenes
AMPHYCOL; Bericht erklärt dies. In diesem Fall später einen bewussten
Collision Generator verwenden. Existing Metin2 output: anderes
Ausgabeverzeichnis wählen oder vorhandene Profil-Dateien bewusst sichern.
Normale Upstream-Exporte folgen weiterhin der vorhandenen Overwrite-Option.
Neue Profil-Dateien werden im gleichen Verzeichnis temporär vorbereitet
und exklusiv per Hardlink publiziert. Das erfordert ein Dateisystem mit
Hardlink-Unterstützung, z.B. NTFS. Keine stillen Fallbacks auf Overwrite.

WMO: Gebäude/Brücke auswählen, Split WMO Groups deaktivieren.
Normale Renderer-Gruppen werden nach Auswahl berücksichtigt; nicht
sichtbare Kollisionsgruppen werden ebenfalls geprüft, sofern nicht
ausdrücklich ausgeschlossen. MOPY/MPY2-Flags werden nach der VMAP-
Auswahlregel interpretiert: explizite Kollision oder normale Renderfläche,
die nicht nur Detail ist. Unreachable und Antiportal ausgeschlossen.
Referenz: https://main.trinitycore.net/d5/d6b/wmo_8cpp_source
Die Originalflags werden im JSON aufgezeichnet, nicht mit Metin2-Rollen
gleichgesetzt. MPY2 (16-bit Flags und Material), MOVX (32-bit Indices)
werden eingelesen. Weitere moderne WMO-Chunkvarianten sind nicht
vollständig verifiziert.

Doodads: gewünschten Set-Haken im WMO-Viewer setzen. Bei aktivierter
Bake-Option werden referenzierte M2-Instanzen samt Render-Mesh, UVs,
Material und vorhandener Originalkollision mit derselben Transformation
eingebettet. Ohne ausgewähltes Set keine Doodads. Mehrere alternative
Doodad-Sets nicht blind kombinieren. Die normale Placement-CSV ist
NICHT transformiert und darf nicht erneut auf das gebackene Modell
angewendet werden. Nicht-M2-Doodads sind ein expliziter Fehler.
Legacy-MPQ-Spezialexporter, M3, animierte Charaktere, Terrain/ADT,
Flüssigkeiten, weitere Spiele und Cross-Map-Platzierung bleiben außerhalb
dieser statischen Exportstufe.

## 7. Offline-Vorschau und echter Jolt-Playtest

Die .metin2.preview.html per Doppelklick im Browser öffnen.
WebGL2, untexturierte Renderfläche, grünes Kollisionsdrahtgitter,
X-Ray, optional transparente Kollisionsflächen, Drehen per Maus,
Shift+Drag zum Verschieben, Mausrad zum Zoomen, Top/Front/Reset.
Die orange Kapsel ist hier nur eine Größenreferenz.

Für den echten Offline-Playtest nach Abschnitt 3:
~~~powershell
$playtest = (Get-ChildItem .\build-metin2-tools -Recurse -Filter m2-asset-playtest.exe | Select-Object -First 1).FullName
node tools/metin2-playtest.js "C:\Export\rock.metin2.preview.html" "C:\Export\rock.metin2.amphycol" $playtest --floor
~~~
Die ausgegebene lokale http://127.0.0.1:...-URL öffnen. Der Launcher
bindet nur an Loopback, mit zufälligem lokalen Sitzungstoken. Keine
Metin2-Serververbindung und keine Deployment-Konfiguration.
Nur eigene frisch erzeugte Preview-Dateien öffnen.

- Spawn drücken und auf eine begehbare Fläche klicken.
- WASD: Bewegung über den echten gemeinsamen GroundCharacterController
  mit festen 50-ms-Schritten. Keine zusätzliche JS-Kollision.
- Speed: Testgeschwindigkeit cm/s (maximal 600).
- Status: XYZ, Grounded, Blocked, Step, Drop.
- --floor: ausdrücklich optionaler temporärer Boden auf der unteren
  Modellgrenze, sichtbar im Viewer. Nicht in die AMPHYCOL-Datei geschrieben.
  Bei Gebäuden/Brücken ohne diesen Parameter die Originalflächen testen.
- Ctrl+C in PowerShell beendet den lokalen Launcher.

Optional eigener Metin2-Charakter: ein neutrales, trianguliertes, Z-up-OBJ
in nativen cm bereitstellen. Keine Waffe/Helm oder fremden Anbauteile.
~~~powershell
node tools/metin2-playtest.js "C:\Export\house.metin2.preview.html" "C:\Export\house.metin2.amphycol" $playtest --avatar "C:\Export\warrior_novice.obj"
~~~
Die tatsächliche Modellhöhe bleibt unverändert; Fuß-Pivot wird zur
Darstellung auf den Controller-Root gesetzt. Ohne Avatar wird die
Kollisionskapsel bewegt. Der Avatar ist statisch/untexturiert und wird
nur gedreht/verschoben; keine Laufanimation. Die echte Controller-
Kapsel bleibt unverändert und entspricht dem lokal gebauten Profil.
Bekannte gemeinsame Controller-Grenzen (Treppen, Rampen, dünne Decken)
werden nicht durch den Viewer umgangen. Echte Ingame-/Mehrspieler-
Verifikation bleibt Teil des getrennten Physikprojekts.

## 8. Batch und Validierung

Mehrere Modelle im modernen Models-Tab auswählen und gemeinsam als OBJ
exportieren. Der Profilexport läuft pro Asset, Fehler sind im normalen
Exportstatus sichtbar.

Bereits vorhandene .metin2.phys.obj in einem Verzeichnis nachträglich
konvertieren (rekursiv, ohne ursprüngliche Asset-Dateien zu ändern):
~~~powershell
node tools/metin2-batch.js "C:\Export" $generator
node tools/metin2-batch.js "C:\Export" $generator --execute
~~~
Ohne --execute ist es ein Dry-Run. JSON nennt would-convert,
skipped-existing, converted, failed. Kein Überschreiben.

Unabhängige Reader-Kontrolle:
~~~powershell
& $validator validate "C:\Export\rock.metin2.amphycol"
& $validator inspect "C:\Export\rock.metin2.amphycol"
~~~
Der .collision.json-Bericht enthält Quell-/Zielabmessungen, Transform,
WMO-Flags und Face-Indizes, ausgewählte Doodad-Instanzen, DDS-Header-
Validierung, optionales GR2-Ergebnis und Hinweise. Der native Exact-
Importer vergleicht Float32-Vertices/Indices nach Readback. Keine
Behauptung, ungemessene Höhen-/Laufbarkeitsmetriken seien null Fehler.
Ducky lädt die gleichnamige .gr2/.amphycol-Paarung, sofern die native
GR2-Kompatibilität gegeben ist. Keine erneute Skalierung beim Import.

## 9. Tests und Abnahmeliste

~~~powershell
$tests = Get-ChildItem .\tests\metin2-*.test.js | Select-Object -ExpandProperty FullName
node --test @tests
$env:M2_AMPHYCOL_GENERATOR = $generator
$env:M2_GR2_WRITER_ROOT = "C:\DeinPfad\blendergranny"
$env:M2_PYTHON = (Get-Command python.exe).Source
node --test @tests
~~~
Die optionalen realen Generator-/GR2-Tests sind ohne gesetzte Variable
SKIP, nicht PASS. Für den Generator-Test muss der Validator neben der
Generator-EXE liegen. Synthetische Assertions und Syntaxprüfung in der
Autoren-Sitzung sind kein vollständiger Node/NW.js/C++-Build.

Manuelle Abnahme:
1. Einfaches M2 mit Originalkollision, Skalierung 90, X-Ray.
2. M2 ohne Originalkollision: kein erfundenes Mesh.
3. WMO-Haus mit Innenraum/Treppe; WMO-Brücke über/unter; versteckte Flächen.
4. Doodad-Set: eine Instanz mit Rotation und Skalierung; deaktivierter Set.
5. Moderne WMO mit MPY2/MOVX.
6. Texconv DXT5 mit sichtbarem Alpha, vollständige Mipchain, DDS im Client.
7. Statisches GR2 in Ducky und echtem Client, Maße/Pivot und Materialpfade.
8. Playtest: Spawn, Wand, Tür, Stufe, Steigung, Brücke, Kanten.
9. Wiederholter Export, kein Überschreiben, Fehler bei fehlender EXE.
10. Mehrfachauswahl und Batch-Dry-Run; Fehler isoliert behandeln.

## 10. Bekannte Grenzen / Fehlerbehebung

- Native Windows/NW.js-Build und C++-Build hier nicht ausgeführt.
- Echte WoW-/Metin2-Assets und lizenzierte lokale Runtime fehlen in der
  Autoren-Umgebung; kein Nachweis echter GR2-Client-Kompatibilität.
- Der optionale GR2-Writer ist experimentell und kann Modelle ablehnen.
  Bei Fehlern zuerst OBJ + AMPHYCOL exportieren, nicht Daten als
  vermeintlich gültiges GR2 umbenennen.
- Fehlende EXE: absolute Pfade und Settings prüfen. Keine alte MDATR-
  Converter-EXE als Generator wählen.
- WMO Missing MOPY/MPY2 / MODR: Quelle nicht vollständig unterstützt;
  kein Render-Mesh-Fallback als "Originalkollision".
- Buildfehler: Node/Bun/Python/VS/SDK/node-gyp prüfen. Logs aufbewahren.
- Sehr große Assets: schneller Exact-Importer statt quadratischer
  Oberflächenmetrik; Ausgangsgeometrie auf Größe prüfen.
- Falsche GR2-Maße: keine zweite Achsen-/Skalierungsanpassung im Viewer;
  .collision.json und .gr2.json prüfen.
- Character Mesh bleibt optional, keine automatische Beschaffung
  proprietärer GR2-Dateien und keine Animation.
- Sicherheit: Originalassets und Codex-Branch unverändert, keinerlei
  Live-Server-Änderung. Nur lokal autorisierte Assets verwenden.

## Build-Hinweis: Windows-Pfade und Lockfile

Ein realer Windows-Build mit Bun 1.4.5 meldete eine veraltete adm-zip-Revision
im Upstream-bun.lock und anschließend `gyp: amphy not found` bei einem
Arbeitsordner mit Leerzeichen. `bun install` aktualisiert das Lockfile lokal;
der vorliegende Commit generiert kein ungeprüftes Lockfile. Lokale Änderungen
am Lockfile vor einem späteren Pull prüfen und nicht blind verwerfen.
Der native Build startet nun Node mit dem aufgelösten node-gyp.js und einem
Argumentarray ohne Shell; der --nodedir-Pfad bleibt ein einziges Argument.
Der Fix ist im Quellcode geprüft, der vollständige Windows-Build noch offen.
Falls weitere Upstream-Tools Pfadprobleme zeigen, vorläufig einen Arbeitsordner
ohne Leerzeichen verwenden und den konkreten Fehler dokumentieren.

## GR2 structural crash fix (experimental)

Static OBJ conversion now binds every vertex to a single identity root bone,
so the pinned external writer emits full root model/material/texture/vertex/
topology arrays rather than the incomplete all-rigid branch. The adapter also
writes vertex component string pointers according to the declared inline layout.
An independent raw 32LE structure gate validates CRC, sections, pointer fixups,
model/skeleton bindings, material/texture links and rigid vertex weights before
geometry readback. A passing report now includes `staticStructure: pass`.
This remains raw version 7 / type tag 0x80000037, NOT a legacy version 6 writer.
Native Granny/Ducky/Metin2 compatibility is still unverified. Re-export into a
new directory; existing Metin2 outputs are deliberately not overwritten.

Optional native decoder check (Windows x64 Python): set `M2_GRANNY_DLL` to
an absolute path to the locally licensed 64-bit Granny runtime used by your
WorldEditor before launching wow.export. The isolated Python process calls
GrannyReadEntireFileFromMemory, GrannyGetFileInfo and GrannyFreeFile; a null
return, exception or decoder crash prevents publishing the staged Metin2
outputs. A successful report has `nativeDecoder: native-read-pass`; this is
not a full render, material, animation or client acceptance test. Without the
environment variable the report says `nativeDecoder: not-tested`.


## Native Granny SDK GR2 backend (Windows x64, experimental)

Uses the local licensed Granny 2.11.8.0 header and import library; no SDK files
are distributed. The SDK serializes a static single-root model with PNT332
vertices and 16-bit indices, external texture references and full root arrays.
It writes standard version 7, 32-bit little-endian disk format through the SDK,
not a hand-built version 6 header. The converter reads the output back using
the same DLL, checks geometry including UV/normal/index data, diffuse texture
bindings, and instantiates the model. Ducky and actual client rendering still
require acceptance testing. No Python or BlenderGranny is needed in this mode.

PowerShell from the wow.export repository:

    $AC = "$env:USERPROFILE\Desktop\AC_work-editor-test"
    $SDK = "$AC\metin2_client\Srcs\Extern\x64"
    $DLL = "$AC\metin2_client\Srcs\Client\bin\WorldEditor\x64\Debug\granny2_x64.dll"
    cmake -S native/gr2 -B build-gr2 -A x64 "-DM2_GRANNY_SDK_ROOT=$SDK" "-DM2_GRANNY_DLL=$DLL"
    cmake --build build-gr2 --config Release
    $env:M2_GR2_CONVERTER = (Resolve-Path .\build-gr2\Release\m2-gr2-converter.exe).Path
    node --test tests/metin2-gr2.integration.test.js
    bun build.js win-x64
    Start-Process ".\bin\win-x64\wow.export.exe"

Enable Metin2 profile, DDS and GR2 as before; the environment variable
selects native backend before the experimental Python fallback. The Python and
BlenderGranny paths are not needed in native mode. Launch from the same
PowerShell. Never publish an output when native conversion or readback fails.
The converter's DLL is copied from the specified WorldEditor path at build.

Alternatively paste the converter executable's absolute path into the new
`Native GR2 converter` settings field and Apply. This persists the choice;
the environment variable is only required for the optional test or if the
settings field is blank.

## Embedded static WoW FX materials and DDS mirroring

Native GR2 exports preserve supported M2/WMO blend modes and render flags in
versioned material ExtendedData (M2FXVersion, M2FXBlend, M2FXFlags). Material
aliases distinguish meshes that share textures but use different render states.
Requires matching EterGrnLib updates on AC_work feature/advanced-3d-physics.
Rebuild the native converter and wow.export together. Static geometry and collision
remain unchanged. Unsupported blend modes or missing textures appear in the export
report source.fxMaterials.warnings. This is not a dynamic particle, skeletal or billboard exporter. Test opaque+FX mixed assets in editor and client.

Enable Copy DDS to the game texture folder automatically in settings. If Local DDS
folder is blank, the absolute Game texture prefix is used as the real directory.
Otherwise the explicit local directory is used (e.g. a development pack folder).
DDS remain in the normal export bundle as well. Existing identical DDS are reused;
conflicting files fail without overwriting. New mirrored files are rolled back if
export publication fails. This setting is opt-in.

M2 first idle (ID 0, variation 0; first animation fallback) and global-loop
UV translation/rotation/scaling tracks now have an initial embedded timeline
implementation. Only loaded step/linear source tracks, up to 512 keys per track,
are accepted. Unsupported tracks are listed in the FX report. Client uses a
shared clock for these ambient loops. No skeletal, particle, ribbon, per-instance
animation selection, animated color/opacity or billboard support yet.

Preserve WoW material FX and supported UV animation is enabled by default for
native GR2; disable this setting to fall back to the original static material
export while diagnosing compatibility. The native converter accepts the legacy
4-column material table, the 6-column FX table and the 7-column UV table.

## Texture identity regression fix

DDS originally used m2tex_<SHA-256 of DDS bytes>.dds. New exports use the
source-aware naming described below.
Native Metin2 OBJ export uses file-data IDs for material identities, regenerates
its dedicated source PNGs with the requested alpha channels instead of reusing
shared PNGs, and reports exact material-to-texture bindings. Existing sequential
DDS are not deleted or overwritten. UV animation is separately opt-in (default
false) while validating static materials. Re-export and restart the editor.

## Embedded animated color and opacity (experimental)

Enable Preserve WoW material FX and Experimental: animate WoW color, opacity
and texture weight to include M2 RGB, fixed-point alpha and texture-weight tracks
in M2FXColor material ExtendedData. Only loaded idle/global step and linear tracks
are supported. This option is independent of UV animation and off by default.
Rebuild both the native GR2 converter and the shared EterGrnLib before testing.
The report includes animatedColorMeshCount and per-material animatedColor.
No particles, ribbons, skeletal or billboard animation are introduced by this change.

The source metadata now includes a per-M2 (including every baked WMO doodad)
sourceFx inventory: source version, bone flags for spherical/cylindrical
billboards, animation count and the original ribbon/particle header counts.
Unknown or invalid counts are reported as null. These header-only records are
not emitter simulation, billboard transforms or skeletal animation export.
Use them to identify which real assets exercise the next runtime features.

## Embedded rigid spherical billboards (experimental)

Enable Preserve WoW material FX and Experimental: render rigid WoW spherical
billboards. Transparent M2 triangles rigidly weighted to a single original
spherical billboard bone are isolated per bone; UV-derived planar frames and
original bone pivots are transformed through WMO doodad and profile coordinates.
The runtime uses the current camera axes and preserves world placement and uniform
scale. Rest-pose only; cylindrical/mixed-weight/nonplanar or ambiguous frames
remain static. No particles or bone-animation playback yet. Collision is unchanged.
The native report includes billboardMeshCount; rebuild converter and EterGrnLib.

## Source particle definition decoder

Extended M2 272/274 particle records are decoded with MD21 bounds, array/key
budgets, and per-emitter errors. Original position, flags, texture IDs, animation
tracks and lifetime curves are retained in the collision report's sourceParticles
(M2) or sourceParticleModels (WMO, once per source model ID), without modifying
render/collision geometry. External animation slots are explicitly marked;
raw packed values and source coordinates are retained. This is diagnostic/source
data only: no particle texture dependency publication, GR2 embedding or runtime
simulation yet. Unknown versions or malformed records never block static export.

## Experimental plane particle runtime

Enable Preserve WoW material FX, DDS conversion and Experimental: embedded WoW
plane particles. Supported source emitters are serialized in M2FXParticles
ExtendedData on one bound material. Original texture-only dependencies are included
in DDS conversion and mirroring; no collision or render triangles are added.
The report source.fxParticles lists accepted and individually rejected emitters.
This initial subset uses constant rate and rest-pose planar head particles,
with source lifetime curves and atlas cells; complex flags, animated emission,
external tracks, tails, ribbons, model particles and moving bones are not supported.
Rebuild the native converter and EterGrnLib together. The GR2 report verifies the
particle payload survived SDK readback, not visual parity.

## Particle payload v2

Adds plane/sphere head emitters, source twinkle parameters, fixed16 lifetime
normalization, duplicate-key handling, Z-source direction and three static
texture layers. Layer scaling and packed texture IDs are retained; animated
multi-texture scroll and nonzero compressed gravity are rejected. Fixed-function
multi-texture composition is experimental, not a reconstruction of the WoW pixel
shader. Rebuild the client/editor for v2; native converter stores the opaque
string and does not need a format change. V1 payloads remain readable.

## Source-aware shared DDS library

WoW textures now use a sanitized original BLP basename plus FileDataID, e.g.
wall_windowabandn_128844.dds (BGRA8 adds _bgra8). Unknown listfile names use
wow_texture_<FileDataID>; generated textures without a source ID retain content
hash naming. Material aliases, doodads and particle references use the same
resolved path. Stable names assume the same listfile basename and DDS format.

When automatic DDS copying is enabled, the configured game directory is the
shared library. Both export and mirror directories keep a .metin2-texture-index
folder containing per-DDS original source hashes. Preserve this folder for
future exports; exclude it from client packing. It is not required by the game.
A compatible manually edited DDS with matching original provenance is reused,
including its actual dimensions. Changed upstream DDS bytes receive a deterministic
_v<hash> suffix, as do untracked conflicting files. Different IDs are intentionally
separate even when their pixels match, so editing one source does not modify
another. If local and mirrored copies differ for the same source, export stops
without overwriting; use a fresh export folder or reconcile the copies first.
Existing hash-named DDS and old GR2 references are never renamed or deleted.

## Native rig export v1 (experimental)

Standalone M2 export can opt into native Granny bone/vertex-weight and clip
export. Uses the exact compacted OBJ vertex order and source parent hierarchy,
with an identity root and stable bone names. Inline linear translation, rotation
and scale tracks are converted to profile coordinates; constant tracks also
supported. Spline tracks, external SKEL
and skinned billboard hierarchies are explicitly rejected or listed as skipped.
Do not enable billboard/particle export together with rig v1. WMO remains static.
Collision remains the original static rest-pose collision; do not use it as
moving collision. Native rig playback in world instances requires follow-up
integration. The temporary rig interchange is not a game dependency.

External ANIM loading now reuses the bounded source-slot resolver and existing
M2 loader, verifies original offset counts, and supports aliases with matching
durations. Invalid aliases and missing or incomplete external tracks are reported.
Rotation intervals include extra samples at 33 ms to approximate source SLERP.
Native SDK integration fixture exercises mixed weights and two clips.

Native rig assets are marked via Granny ExporterInfo (`Metin2 native M2 rig`,
major revision 1). AC_work exposes clip selection, local-clock seeking and
copy-out pose/composite matrices; see docs/NATIVE_M2_ANIMATION_INTERFACE.md
in AC_work. Existing CArea motion-0 playback is reused. Source collision is
still static, and no server or physics behavior is changed. Native readback
checks actual SDK samples at time zero and clip midpoint.

Global M2 tracks now read inline regardless of clip external flags; external
ANIM patching skips global tracks. Each native clip samples the source global
periods, and a separate `M2_-1_0` ambient loop is produced when their combined
period is <=600 seconds. The loop is preferred over non-idle ordinary clips.
Ordinary clip replays reset the global phase. Step transitions are approximated
by a 1 ms ramp because v1 uses one linear curve per channel. Spline interpolation
remains unsupported; it is not guessed or flattened.

## Translation-only moving platform export (experimental)

Enable native M2 rig and set Platform collision source bone (zero-based original
bone; -1 disables). Optional clip name selects a translation-only loop starting
and ending in the bind pose. The selected clip becomes Granny clip 0, matching
existing CArea auto-play. Exact float32 source render/collision coordinate
matches and identical rigid translation distinguish original stationary-frame
and platform collision triangles; ambiguous, mixed-motion or unmatched original
triangles reject the export. For a known platform-only M2, the explicit whole
collision checkbox allows simplified collision, but only when all original
render vertices share the platform motion. No render triangles are substituted.

Ordinary `.amphycol` contains stationary frame only. `.platform.amphycol` is a
separate exact original moving mesh, never to be loaded as static geometry.
`.platform.json` records model-relative bind-space translation keys, clip name,
source bone, filenames and triangle counts. It is an integration manifest, not
an automatically consumed runtime asset. With the generator disabled only OBJ
and metadata are emitted. Reset the platform bone to -1 for unrelated assets.
WorldEditor/Jolt must create an explicit kinematic platform-only body before
this is safe for gameplay; no server synchronization is implemented here.

Platform bone `-2` automatically selects a unique moving translation among
weighted bones in the first compatible loop, including equivalent child
motion. It still applies the full original-collision partition checks, and
rejects ambiguous independent moving translations. `-1` stays the default.

Platform exports now use internal M2RIG 2 and embed a versioned Granny model
ExtendedData variant (M2Platform* fields) containing original bone, clip 0,
triangle counts, collision-file flags, duration and translation keys. The
native reader verifies the variant and actual sampled composite matrices
against the key data, including maximum displacement. Ordinary rigs still
use M2RIG 1. Platform JSON remains a diagnostic/integration manifest; the
runtime can obtain the same metadata directly from the GR2 once the consumer
is integrated. Collision file flags: bit 0 stationary, bit 1 moving.


### Reproducible elevator acceptance test

Build the local licensed Granny SDK converter as described above, then
set M2_GR2_CONVERTER and the optional M2_AMPHYCOL_GENERATOR to absolute
local executable paths. Run:

    node --test tests/metin2-rig.test.js tests/metin2-platform.test.js tests/metin2-gr2.integration.test.js tests/metin2-platform.integration.test.js
    node tools/metin2-elevator-fixture.js <fresh output directory>

The fixture is an original synthetic platform and stationary frame, with
no dependencies on a WoW installation. It moves 400 cm over an 8-second
loop: wait 1 second, travel 3, wait 1, return 3. Use --texture with an
existing absolute game DDS for a textured fixture, or
--no-collision-generator for a visual-only diagnostic.
Native tests skip when the relevant local executable is unavailable.
Expected native result: two clips, three bones including synthetic root,
36 render triangles, 24 stationary collision triangles, 12 moving
collision triangles, platformReadback=pass. The native converter must
verify the embedded translation metadata against sampled Granny matrices.
A successful fixture export does not prove in-game character transport;
that requires Jolt integration and a playtest.

## Animated WMO doodads v1 (opt-in)

Enable Bake selected WMO M2 doodads and Experimental: animate collision-free WMO
 doodads with the native converter. Each eligible instance receives independent
bones and its original placement rotation, scale and pivot. Stationary geometry
is bound to the identity root. A combined native ambient clip M2_-1_0 repeats
seamless source idle/global loops at a common period (up to 600 seconds, 255
source bones and two million keys). Existing CArea motion-0 playback is reused.
Doodads with original collision, external SKEL, unsupported tracks, or ambiguous
loop/budget cases remain static with explicit source.wmoRig.skipped diagnostics.
No moving collision is created or removed. If no eligible instances remain, the
asset uses the unchanged static pipeline. M2RIG 3 preserves root-only geometry as rigid meshes, so the existing static
billboard and particle paths remain available in the same WMO. Emitter-bearing
and billboard-weighted instances stay static until bone-bound FX are supported.
Rebuild the native converter; standalone M2 and elevator protocols 1/2 retain
their previous weighted-mesh policy. Static collision is unchanged.

## Direct external SKEL support

The native rig source resolver loads a standalone external SKEL hierarchy using
its own sequence table, global sequences and external ANIM offsets. Original M2
geometry, weights, material data and collision arrays are unchanged. Both
standalone native M2 and animated WMO doodads use this resolver. Source skeleton
FileDataID is reported. Inherited SKEL (SKPD parent reference) is deliberately
rejected, rather than combining incompatible hierarchies or source slot indices.
Global sequence tracks are not re-converted while external SKEL ANIMs are patched.
No external SKEL file is needed in the resulting native GR2 runtime. Source game
file and native Windows acceptance are still required.

## Future character and equipment roadmap

See [Character & Equipment Pipeline](docs/CHARACTER_EQUIPMENT_ROADMAP.md)
for the planned weapon, armor, creature, pet, mount, retargeting and native
preview milestones. This is future scope, not an enabled export feature.

### Built-in recommended Metin2 export settings

Choose the appropriate preset in Settings or use the quick selectors in Maps and Models. Static and map profiles keep material FX definitions but leave experimental animated UV/color, billboards and particles off; the separate FX profile enables them. Bone rig and platform profiles are intentionally separate, and platform auto detection fails on ambiguity. The presets set 96 cm/source unit as a starting point, not a measured character calibration. You can adjust standalone model scale after applying a preset. Never mix a moving collision export with static map collision. The presets retain configured tools and folders; they do not install or rebuild the native Granny converter or collision generator. Use fresh output directories for repeated exports. See docs/METIN2_MAP_EXPORT.md for map constraints.
