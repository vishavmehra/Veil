import React from "react";
import { Composition } from "remotion";
import { Film } from "./Film";
import { FPS, HEIGHT, TOTAL, WIDTH } from "./plan";

export const Root: React.FC = () => (
  <Composition id="Film" component={Film} durationInFrames={TOTAL} fps={FPS} width={WIDTH} height={HEIGHT} />
);
