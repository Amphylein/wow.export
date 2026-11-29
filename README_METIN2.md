# Metin2 Static Asset Export — Entwicklungsstand 1

Branch: feature/amphycol-export. Ausgangspunkt: Upstream 81cc25e4.
Die Erweiterung ist experimentell. Der normale OBJ-Export bleibt erhalten,
das neue Profil erzeugt zusätzliche Dateien. Offizielle automatische Updates
sind in diesem Fork deaktiviert, damit sie den eigenen Build nicht ersetzen.

## Funktionsumfang und Grenzen

- Moderne M2- und WMO-Modelle im Models-Tab, Exportformat OBJ.
- M2: originale Collision-Vertices und Triangle-Indices aus dem M2-Loader.
- WMO: MOVT/MOVI/MOPY aller ausgewählten Gruppen, auch ohne Render-Batches.
  Explizite Kollisionsflächen und normale Renderflächen ohne Detail-Flag
  werden nach der dokumentierten VMAP-Filterregel ausgewählt. Unreachable-
  und Antiportal-Gruppen werden ausgeschlossen. Referenz der Semantik:
  https://main.trinitycore.net/d5/d6b/wmo_8cpp_source
  (MOPY/MPY2 face selection and ShouldSkip); keine Übernahme fremden GPL-Codes.
- Quell-Flags und Face-Indizes im JSON-Bericht; keine Behauptung, dass WoW-
  Material-, Sichtlinien- und Laufregeln identisch zu Metin2 sind.
- Gemeinsame Rotation, Skalierung und Pivot von Render- und Collision-Mesh.
- Der externe M2PhysicsLib-Generator schreibt AMPHYCOL im Exact-Modus.
  Kein privater Codec/SDK, keine WoW-Assets, keine Binärdateien im Fork.
- Keine automatische Reduktion der Original-Kollision. Der vorhandene
  Generator prüft die Geometrie mit 0,01 cm numerischer Toleranz; Anzahl
  der ausgewählten Dreiecke muss mit Quelle und Ausgabe übereinstimmen.
  Alle Dreiecke erhalten derzeit die Standardrolle Ground|Blocker des
  vorhandenen CLI. Das ist keine 1:1-Übernahme aller WoW-Gameplay-Flags.
- Wenn der offizielle Reader amphycol-converter neben dem Generator liegt,
  wird die Ausgabe zusätzlich mit dessen validate-Befehl gelesen.
  Ohne Reader steht im JSON generator-report-and-magic-only.
- Kein Kollisionseingang: kein erfundenes AMPHYCOL; Renderkopie und Bericht.
- WMO-Doodad-Instanzen, Flüssigkeiten, BSP-/Kameraregeln, MPY2/MOVX,
  M3, alte separate MPQ-/Legacy-Exporter, animierte/posed Geometrie,
  Split-WMO-Groups, direkte GR2/DDS-Konvertierung und interaktive
  Kollisionsvorschau sind nicht implementiert. Die normale WMO-Placement-CSV
  ist NICHT in den neuen Koordinaten; nicht mit der Metin2-Kopie mischen.
- M2-Geoset-Masken beeinflussen die Renderkopie, nicht die Originalkollision.
  Für den ersten Vergleich alle Geosets aktivieren.
- Grenzen: je Geometrie maximal 1 Mio. Vertices/Dreiecke; bestehender
  Generator kann bei großen WMO wegen seiner Oberflächenprüfung sehr langsam
  sein. Prozess-Timeout 10 Minuten. Keine Umgehung durch stilles Weglassen.
- Die neue Ausgabe wird zunächst in einem temporären Verzeichnis erzeugt;
  bei Fehlern werden nur neu erzeugte Profil-Dateien entfernt. Kein
  Überschreiben bereits vorhandener Metin2-Dateien. Normale Upstream-Exporte
  folgen weiterhin der vorhandenen Overwrite-Einstellung.

## 1. Voraussetzungen für Windows x64

- Git für Windows.
- Node.js (Upstream-CI nutzt 24.9.0).
- Bun (Upstream-CI nutzt 1.3.5; package.json verlangt >=1.2).
- Python 3 für node-gyp.
- Visual Studio Build Tools mit Desktopentwicklung mit C++ und Windows SDK.
- CMake und ein x64 C++20-Toolchain für die separate AMPHYCOL-Bibliothek.

Die Upstream-Build-Konfiguration verwendet NW.js 0.104.1 und native Add-ons.
Der Build lädt die entsprechenden NW.js-Archive und Header herunter.
Die hier beschriebenen Windows-Befehle sind aus dem tatsächlichen
Upstream-Buildskript und CI abgeleitet, nicht in dieser Sitzung ausgeführt.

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
PowerShell danach neu öffnen. Bei Bedarf die CI-Version installieren.
Node-gyp:
~~~powershell
npm install -g node-gyp@latest
node-gyp --version
~~~

## 2. Fork laden und bauen

In einem neuen Arbeitsordner, nicht über die vorhandene Installation kopieren:

~~~powershell
git clone --branch feature/amphycol-export https://github.com/Amphylein/wow.export.git
cd wow.export
bun install --frozen-lockfile
node --test tests/metin2-export.test.js tests/metin2-export.integration.test.js
bun build.js win-x64
~~~

Die upstream-konfigurierte Ausgabe liegt in bin\win-x64\wow.export.exe.
Wenn der Build erfolgreich war:
~~~powershell
Start-Process ".\bin\win-x64\wow.export.exe"
~~~

Der komplette Ausgabeordner mit NW.js-DLLs, Ressourcen und nativen Add-ons
muss erhalten bleiben; nicht nur die EXE kopieren. Debug-Variante optional:
~~~powershell
bun build.js win-x64-debug
Get-ChildItem ".\bin\win-x64-debug" -Filter *.exe
~~~

Spätere Aktualisierungen:
~~~powershell
git status
git pull --ff-only origin feature/amphycol-export
bun install --frozen-lockfile
node --test tests/metin2-export.test.js tests/metin2-export.integration.test.js
bun build.js win-x64
~~~
Bei lokalen Änderungen zuerst sichern. Keine Upstream-Auto-Updates.
Die ursprüngliche Installation und bestehende Arbeitsverzeichnisse erhalten.

## 3. AMPHYCOL-Generator bereitstellen

Für .phys.obj allein ist kein zusätzlicher Generator erforderlich. Für
.amphycol wird die vorhandene lokale EXE benötigt:
m2-collision-generator.exe. Das ist NICHT der MDATR-Konverter, den Ducky
benutzt. Der optionale amphycol-converter.exe dient hier der Validierung.

Im vorhandenen lokalen M2Physics-Projekt suchen:
~~~powershell
Get-ChildItem -Recurse -Filter m2-collision-generator.exe
Get-ChildItem -Recurse -Filter amphycol-converter.exe
~~~

Falls noch nicht vorhanden, im vorhandenen lokalen Physik-Repository
mit P3 oder neuer (kein Branchwechsel, keine produktive Installation):
~~~powershell
git submodule update --init --recursive
cmake -S M2PhysicsLib -B build-asset-tools -A x64 -DM2PHYSICS_BUILD_TESTS=OFF
cmake --build build-asset-tools --config Release --target CollisionGeneratorTool AmphyColTool
Get-ChildItem build-asset-tools -Recurse -Filter m2-collision-generator.exe
Get-ChildItem build-asset-tools -Recurse -Filter amphycol-converter.exe
~~~
Die -A x64 Option setzt einen Visual-Studio-Generator voraus. Bei anderer
CMake-Toolchain die vorhandene funktionierende x64-Konfiguration verwenden.
Die beiden EXEs nach Möglichkeit im gleichen lokalen Verzeichnis belassen.
Keine fremden EXEs oder proprietären SDKs ins öffentliche Repo laden.

Im neuen wow.export unter Settings → Metin2 Static Asset Export:
- Enable Metin2 profile aktivieren.
- Write AMPHYCOL using external exact generator aktivieren.
- Absoluten Pfad zu m2-collision-generator.exe eingeben (ohne Anführungszeichen).
- Alternativ die EXE per Umgebungsvariable setzen:
~~~powershell
$env:M2_AMPHYCOL_GENERATOR = "C:\Tools\m2-collision-generator.exe"
Start-Process ".\bin\win-x64\wow.export.exe"
~~~
Die Einstellung im UI hat Vorrang. Beim Ausprobieren ohne EXE die AMPHYCOL-
Checkbox deaktivieren, dann werden Render-OBJ und Original-Collision-OBJ
geschrieben. Fehlende EXE bei aktiviertem AMPHYCOL führt zu einem Fehler,
nicht zu einer angeblich erfolgreichen Konvertierung.

## 4. Skalierung, Achsen und Ursprung

Der Upstream-M2/WMO-Loader erzeugt (x, z, -y). Unser Profil führt diese
Rotation zurück auf (x, y, z) und arbeitet danach in Z-Up. Die zusätzliche
Euler-Rotation wird um X, dann Y, dann Z ausgeführt. Beide Geometrien nutzen
dieselbe mathematische Transformation. Normale werden nur rotiert;
UVs werden wie beim normalen OBJ-Export übernommen.

Der Faktor ist Zielzentimeter pro WoW-Quelleneinheit. Er ist frei wählbar.
Standard ist absichtlich 1; weder 35 noch 100 ist als allgemeingültiger
Metin2-Asset-Faktor verifiziert. Beispiel: Ein Modell hat 4 Einheiten Höhe,
gewünscht sind 200 cm. Faktor = 200 / 4 = 50. Ein Faktor 35 ergibt für
dieses Modell 140 cm. Kalibriere anhand von Türen, Treppen und einem
Metin2-Charakter bekannter Höhe. Exportiere nicht blind alle Assets mit 35.

Pivot:
- Original: WoW-Ursprung nach Achsenwechsel und Rotation erhalten.
- Bottom center: Mitte der ausgewählten sichtbaren Bounding Box in XY,
  Unterseite auf Z=0.
- Center: Mittelpunkt der sichtbaren Bounding Box auf (0,0,0).
- Custom (cm): Eingabe XYZ in Zielzentimetern nach Rotation/Skalierung.
  Dieser Punkt wird von beiden Meshes abgezogen.

Die Kollision bekommt NIE eine eigene Bounding-Box-Normalisierung. Unsichtbare
Kollisionsflächen können unter Z=0 liegen oder über das Modell hinausragen.
Die Einstellungen sind beim normalen Export persistent; eine Bibliothek
mehrerer benannter Profile ist noch nicht enthalten.

### 4a. Charakterbasierte Kalibrierung

Der menschliche WoW-Mann ist eine sinnvolle erste Referenz. Eine externe
Messung nennt für den obersten Kopfvertex in T-Pose 2,02343 WoW-Einheiten
(https://warcraft.wiki.gg/wiki/Height). Das ist kein in dieser Sitzung
gemessener vollständiger Mesh-Bounds-Wert; der Fußpunkt und die tatsächliche
Modellversion müssen bei der eigenen Messung geprüft werden.

Ein Ziel von 180 cm ergäbe rechnerisch etwa 88,96 als Faktor; das ist nur ein
Beispiel, keine bestätigte Höhe eines Metin2-Kriegers. Die sichtbare Figur
und ihre Kollisionskapsel sind verschiedene Messgrößen. Eine feste Vorgabe
von 35 oder 89 ist nicht eingebaut.

Für die tatsächliche Messung exportiere beide Referenzkörper in neutraler
Pose ohne Waffe, Helm, große Haare, Effekte oder andere Anbauteile als OBJ.
Das normale WoW.export-OBJ ist Y-up. Das Metin2-OBJ muss die tatsächlichen
Granny-/Metin2-Zentimeter unverändert erhalten (keine automatische Größen-
normalisierung in Blender, Ducky oder 3ds Max). Gib die wirkliche Hochachse
des Metin2-OBJ an, üblicherweise Z nach einem Z-up-Export.

~~~powershell
node tools/measure-metin2-scale.js "C:\Export\HumanMale.obj" Y
node tools/measure-metin2-scale.js "C:\Export\warrior_novice.obj" Z
node tools/measure-metin2-scale.js "C:\Export\HumanMale.obj" Y "C:\Export\warrior_novice.obj" Z
~~~

Das Werkzeug berechnet die Höhe max(up) - min(up) anhand der tatsächlich
durch Faces referenzierten Vertices. Es ignoriert unbenutzte Vertices,
unterstützt positive und relative OBJ-Indizes und gibt Min/Max,
XYZ-Abmessungen, Fuß-/Kopfgrenzen und den Faktor als JSON aus. Es verarbeitet
keine GR2-Dateien direkt und setzt keine Einheiten oder Achsen stillschweigend
voraus. Der Faktor ist Zielgröße / Quellgröße.

In Settings → Metin2 Static Asset Export können die beiden gemessenen
Höhen eingetragen und per Apply reference scale als persistenter
Skalierungsfaktor übernommen werden. Der neue .collision.json-Bericht
enthält außerdem die Quellabmessungen in Y-up und die Zielabmessungen in cm
(Z-up), damit spätere Exporte überprüfbar sind.

Mit dem Faktor zuerst Türen, Treppen, Geländer und Brücken in mindestens
zwei Referenzmodellen prüfen. Den Faktor danach für die gesamte Objektgruppe
verwenden, nicht jedes Asset unabhängig auf Charakterhöhe normalisieren.

Zusätzliche synthetische Tests:
~~~powershell
node --test tests/metin2-measurements.test.js
~~~
Keine echte WoW-/GR2-Referenzmessung oder GUI-Abnahme wurde dadurch ersetzt.

## 5. Erster Test

1. Im Models-Tab ein modernes M2-Steinmodell auswählen. OBJ wählen.
2. Apply current animation pose ausschalten, Geosets aktivieren.
3. Metin2-Profil aktivieren und Scale z.B. 35 als ersten Test setzen.
4. Pivot Original oder Bottom center auswählen. Texturen aktivieren.
5. Export starten. Das normale OBJ und die Metin2-Kopie bleiben getrennt.

Beispiel:
~~~text
rock.obj
rock.mtl
rock.metin2.obj
rock.metin2.phys.obj
rock.metin2.amphycol
rock.metin2.collision.json
rock.metin2.generator.json
~~~
Die Metin2-Renderkopie referenziert die MTL/Textures des normalen Exports.
Die .phys.obj ist das ausgewählte Original-Collision-Mesh, nicht das
Render-Mesh. Wenn AMPHYCOL deaktiviert ist, fehlen die beiden entsprechenden
Ausgaben. Bei einem Modell ohne Originalkollision fehlen alle drei
Kollisionsausgaben und der Bericht erklärt dies.

Danach WMO (Gebäude/Brücke) testen. Split WMO Groups deaktivieren, gewünschte
Gruppen auswählen. Zunächst ohne Doodads testen. Doodad-Set/Placement-CSV
wird vom neuen Profil nicht eingebaut oder transformiert. Unbekannte
MPY2/MOVX-Formate werden explizit abgelehnt.

## 6. Kontrolle und Übergabe an Metin2

Öffne die .metin2.obj und .metin2.phys.obj in einem gemeinsamen OBJ-fähigen
Viewer, ohne weitere automatische Achsen-/Skalierungsanpassung. Für GR2
benötigst du vorerst weiterhin deinen vorhandenen GR2-Exportworkflow.
Bei der GR2-Konvertierung keine zweite Skalierung oder Pivot-Änderung
anwenden. Verwende denselben Dateistamm für GR2 und AMPHYCOL, beispielsweise
rock.metin2.gr2 und rock.metin2.amphycol. Danach kann Ducky beide laden,
sobald der GR2-Export dieselbe Geometriebasis beibehält.
Die tatsächliche Begehbarkeit muss noch mit Jolt geprüft werden.

Unabhängiger Lesecheck:
~~~powershell
& "C:\Tools\amphycol-converter.exe" validate "C:\Export\rock.metin2.amphycol"
& "C:\Tools\amphycol-converter.exe" inspect "C:\Export\rock.metin2.amphycol"
~~~
Der JSON-Bericht enthält Skalierung, Pivot, Rotation, ausgewählte Dreiecke
und WMO-Face-Flags. Nicht gemessene semantische Felder des bestehenden
Generators sind kein Nachweis fehlerfreier Begehbarkeit.

## 7. Reproduzierbare Tests / aktueller Status

~~~powershell
node --test tests/metin2-export.test.js tests/metin2-export.integration.test.js
~~~
Für den optionalen echten Generator-Test:
~~~powershell
$env:M2_AMPHYCOL_GENERATOR = "C:\Tools\m2-collision-generator.exe"
node --test tests/metin2-export.test.js tests/metin2-export.integration.test.js
~~~
Der echte Test verlangt auch amphycol-converter.exe im gleichen Ordner.
Ohne gesetzte Variable ist dieser Test ausdrücklich SKIP.

In der Autoren-Sitzung: 13 synthetische Geometrie-Assertions wurden mit
denselben JavaScript-Funktionen erfolgreich ausgeführt (Achsen, Skalierung,
Pivot, Rotationen, Winding, Hidden Collision, Flag-Filter, fehlerhafte
Indices, fehlende Flags, leere Kollision und unveränderte Quellarrays).
Die erneut direkt vom gepushten Commit geladenen Funktionen bestanden dieselben 13 Assertions. Die geänderten JavaScript-Dateien wurden zusätzlich syntaktisch geparst. Die Node-Dateisystemtests, der externe Generator, der echte Windows/NW.js-
Build, GUI, WoW-Asset-Abnahme, Ducky/GR2 und Jolt-Ingame sind noch nicht
ausgeführt. Diese Anleitung ist kein Release- oder 1:1-Freigabenachweis.

## 8. Fehlerbehebung

- Generator not found: absoluten Pfad zum m2-collision-generator.exe
  kontrollieren. Nicht die amphycol-converter.exe auswählen.
- MOPY missing/mismatched / MPY2/MOVX: nicht unterstützte WMO-Geometrie.
  Bericht und Asset-ID notieren; kein Fallback auf Render-Mesh.
- Existing output: anderes Ausgabeverzeichnis wählen oder eigene alte
  Profil-Dateien bewusst sichern/entfernen.
- Generator failed / timeout: zunächst nur .phys.obj exportieren und
  den Generator separat testen. Große Meshes können sehr langsam sein.
- Modell liegt auf der Seite: in der Importsoftware keine zweite
  Y-Up/Z-Up-Umrechnung vornehmen. Das Profil liefert Z-Up.
- Modell und Kollision passen nach GR2 nicht: GR2-Import/Export-Transformation
  mit der .collision.json vergleichen, nicht nur die Kollision skalieren.
- Native Buildfehler: Node, Bun, Python, C++ Build Tools, SDK und
  node-gyp prüfen. Build-Log aufbewahren. Nicht die Originalinstallation
  überschreiben.

## Nächste Schritte

Native Windows- und echte Asset-Tests; WMO-Doodad-Instanzen und moderne
WMO-Varianten; bessere Generator-Anbindung für große Meshes; visuelle
Kollisionsvorschau und benannte Profile; später eigenständige GR2/DDS-
Pipeline und Jolt-Playtest mit steuerbarem Charakter. Keine Produktions-
oder Metin2-Server-Änderung. MIT-Lizenzhinweise des Upstreams bleiben erhalten.
Die Rechte an exportierten Spiel-Assets sind separat zu beachten.
