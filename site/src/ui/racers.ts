/**
 * Who races. Each needs its network at public/models/<id>.onnx. The first three
 * are the papers' own; `ours` is Large-Scale trained further on changing mazes.
 */
import type { RobotId } from '../scene/robots';

export const RACERS: readonly RobotId[] = ['ariadne', 'large', 'hdplanner', 'ours'];

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four'];
export const HOW_MANY = NUMBERS[RACERS.length]!;
