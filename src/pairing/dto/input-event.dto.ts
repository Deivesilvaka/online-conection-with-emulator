import { IsIn } from 'class-validator';
import { BUTTONS, ButtonName } from '../interfaces/room.interface';

const ACTIONS = ['down', 'up'] as const;
type ActionName = (typeof ACTIONS)[number];

export class InputEventDto {
  @IsIn(BUTTONS)
  button!: ButtonName;

  @IsIn(ACTIONS)
  action!: ActionName;
}
