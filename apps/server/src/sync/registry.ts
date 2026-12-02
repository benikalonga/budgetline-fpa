import { budgetCommands } from '../domain/budget';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...budgetCommands,
};
