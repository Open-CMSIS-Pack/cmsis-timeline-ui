/**
 * Copyright 2026 Arm Limited
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// generated with AI

/** Ambient declarations for a CMSIS Timeline UI custom view in the browser. */
interface ViewSignal {
  id: string;
  label: string;
  fieldName?: string;
  streamId: string;
  unit?: string;
  analysis: { kind: 'scalar' | 'luma'; sampleRate?: number; duration?: number };
}
interface SampleTuple {
  x: number;
  time?: number;
  values: number[];
}
interface ViewFrame {
  ctx: CanvasRenderingContext2D;
  block: {
    t0: number;
    dt: number;
    width: number;
    items: SampleTuple[];
    cursorSample?: { time: number; values: number[] };
  };
  width: number;
  height: number;
  floating: boolean;
  marker?: number;
  units: string[];
  palette: { text: string; muted: string; bg: string };
  toX(time: number): number;
}
interface CustomView {
  version: 1;
  id: string;
  label: string;
  placement: 'group' | 'signal';
  spacing?: number;
  match(context: {
    stream: { id: string; label: string; vector3D?: { inputs: [string, string, string]; label?: string } };
    signals: ViewSignal[];
    allSignals: ViewSignal[];
    signal?: ViewSignal;
  }): string[] | undefined;
  draw(frame: ViewFrame): void;
}
declare function registerView(view: CustomView): { dispose(): void };
