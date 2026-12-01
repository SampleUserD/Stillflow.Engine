import { parse } from '@babel/parser';
import generate from '@babel/generator';
import * as t from '@babel/types';

export function parseJsx(source: string): t.Node {
  const ast = parse(source, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  const stmt = ast.program.body[0];
  if (!t.isExpressionStatement(stmt)) {
    throw new Error('Expected JSX expression statement');
  }
  return stmt.expression;
}

export const serializeNode = (node: t.Node): string => generate(node).code;
