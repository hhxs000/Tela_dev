// Location card (kept in its own module for the canvas dispatcher; shares code with the character card).
import type { NodeBox } from '../../core/types';
import { LocationNode as LocationNodeImpl } from './CharacterNode';

export function LocationNode({ id, box }: { id: string; box: NodeBox }) {
  return <LocationNodeImpl id={id} box={box} />;
}
