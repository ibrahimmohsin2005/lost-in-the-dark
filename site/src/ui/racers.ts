/**
 * Who races. Each needs its network at public/models/<id>.onnx; a fourth joins by
 * adding that file and its id here.
 */
import type { RobotId } from '../scene/robots';

export const RACERS: readonly RobotId[] = ['ariadne', 'large', 'hdplanner'];

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four'];
export const HOW_MANY = NUMBERS[RACERS.length]!;
