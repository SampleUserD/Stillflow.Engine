export interface BranchController {
  readonly elements: readonly Node[];
  readonly patch: (dirty: number) => void;
}

interface AnchorNode extends Comment {
  _sf_branch?: number;
  _sf_ctrl?: BranchController | null;
}

export function reconcile_if(
  anchor: AnchorNode,
  active_index: number,
  factories: readonly (() => BranchController)[],
  dirty: number
): void {
  // 1. Активна та же ветка — точечно патчим её узлы с передачей родительской битовой маски
  if (anchor._sf_branch === active_index) {
    anchor._sf_ctrl?.patch(dirty);
    return;
  }

  // 2. Ветка сменилась — удаляем все DOM-узлы старой ветки
  if (anchor._sf_ctrl) {
    const old_els = anchor._sf_ctrl.elements;

    for (let i = 0; i < old_els.length; i++) {
      old_els[i].parentNode?.removeChild(old_els[i]);
    }

    anchor._sf_ctrl = null;
  }

  anchor._sf_branch = active_index;

  if (active_index >= 0 && active_index < factories.length) {
    const ctrl = factories[active_index]();
    anchor._sf_ctrl = ctrl;

    const parent = anchor.parentNode!;
    const new_els = ctrl.elements;

    for (let i = 0; i < new_els.length; i++) {
      parent.insertBefore(new_els[i], anchor);
    }
  }
}
