# Jig Simulation Lab (web)

The Jig Simulation Lab running in a web browser: batch jig stratification and the intermediate foreign component
(IFC), from King's equilibrium model to a stroke-by-stroke particle model of the jig.

**Open it: https://grerley.github.io/jig-lab-web/**

Pages: Explore (equilibrium beds with live sliders), Live jig (the particle model running as you watch), Build (every
setting at every level), Runs (results kept in your browser), Data (the recorded coal and tracer tests and their
fits), Magnets (magnetic IFC design) and Validate (a self-test against the Python lab's reference values).

The particle models run the lab's C code compiled to WebAssembly (`js/jigcore.wasm`). The rest is a JavaScript port
of the Python lab. This repository holds only the built web lab; the source lab is kept separately.

Copyright (c) 2026 Grerley Mutibura and Laurie C. Woollacott. All rights reserved. The tracer-test data are
Prof L. C. Woollacott's experimental records, included with his permission. The js-yaml library in `js/vendor/` is
used under its MIT licence (`js/vendor/js-yaml.LICENSE`).
