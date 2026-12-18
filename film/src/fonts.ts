// The film's typefaces, all SIL OFL 1.1 (@fontsource packages), copied into public/fonts so a render never touches the network.
// Instrument Serif for display, IBM Plex Sans for words, IBM Plex Mono for labels, probes and numbers.
import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";

loadFont({ family: "Instrument Serif", url: staticFile("fonts/instrument-serif-latin-400-normal.woff2"), weight: "400", style: "normal" });
loadFont({ family: "Instrument Serif", url: staticFile("fonts/instrument-serif-latin-400-italic.woff2"), weight: "400", style: "italic" });
for (const w of ["300", "400", "500", "600"]) loadFont({ family: "IBM Plex Sans", url: staticFile(`fonts/ibm-plex-sans-latin-${w}-normal.woff2`), weight: w, style: "normal" });
for (const w of ["400", "500", "600"]) loadFont({ family: "IBM Plex Mono", url: staticFile(`fonts/ibm-plex-mono-latin-${w}-normal.woff2`), weight: w, style: "normal" });
