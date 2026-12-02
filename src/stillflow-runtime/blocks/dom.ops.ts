export const first_node = (root: Node | Node[]): Node =>
  Array.isArray(root) ? root[0] : root;

export function insert_roots(parent: Node, root: Node | Node[], before: Node | null): void {
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) {
      parent.insertBefore(root[i], before);
    }
  } else {
    parent.insertBefore(root, before);
  }
}

export function remove_roots(parent: Node, root: Node | Node[]): void {
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) {
      parent.removeChild(root[i]);
    }
  } else {
    parent.removeChild(root);
  }
}

export function clear_dom_list(
  parent: Element,
  roots: readonly (Node | Node[])[],
  exclusive: boolean
): void {
  if (roots.length === 0) return;
  if (exclusive) {
    parent.textContent = '';
  } else {
    for (let i = 0; i < roots.length; i++) {
      remove_roots(parent, roots[i]);
    }
  }
}

/** Обмен местами двух DOM-узлов (учитывает случай, когда узлы стоят рядом) */
export function swap_dom_nodes(parent: Node, node_a: Node, node_b: Node): void {
  if (node_a === node_b) return;
  const after_a = node_a.nextSibling;
  if (after_a === node_b) {
    parent.insertBefore(node_b, node_a);
  } else {
    parent.insertBefore(node_a, node_b);
    parent.insertBefore(node_b, after_a);
  }
}
