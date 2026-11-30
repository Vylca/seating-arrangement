import { describe, expect, it } from 'vitest';
import { useStore } from '../src/store/store';
import { addClass, addStudent, createGroups, findGroupPlan, moveToGroup, swapGroups, updateGroup } from '../src/store/actions';

describe('swapping group cards', () => {
  it('swaps positions and keeps "Group N" numbering by position', () => {
    const c = addClass('Test');
    const ids = Array.from({ length: 6 }, (_, i) => addStudent(c, { firstName: `S${i}`, lastName: '' }));
    createGroups(c, [2, 2, 2]);
    let gp = findGroupPlan(useStore.getState().project, c)!;
    gp.groups.forEach((g, i) => {
      moveToGroup(c, ids[i * 2], g.id);
      moveToGroup(c, ids[i * 2 + 1], g.id);
    });
    updateGroup(c, gp.groups[1].id, { name: 'Red team' });
    gp = findGroupPlan(useStore.getState().project, c)!;
    const [g1, g2, g3] = gp.groups;
    swapGroups(c, g1.id, g3.id);
    gp = findGroupPlan(useStore.getState().project, c)!;
    expect(gp.groups.map((g) => g.name)).toEqual(['Group 1', 'Red team', 'Group 3']);
    expect(gp.groups[0].members).toEqual(g3.members);
    expect(gp.groups[2].members).toEqual(g1.members);
    // Custom names travel with their group.
    swapGroups(c, g2.id, g1.id);
    gp = findGroupPlan(useStore.getState().project, c)!;
    expect(gp.groups.map((g) => g.name)).toEqual(['Group 1', 'Group 2', 'Red team']);
    expect(gp.groups[2].members).toEqual(g2.members);
    // One undo step per swap.
    useStore.getState().undo();
    gp = findGroupPlan(useStore.getState().project, c)!;
    expect(gp.groups[1].name).toBe('Red team');
  });
});
