import { describe, expect, it } from 'vitest';

import { findComments } from './comments.js';

const diff = (file: string, lines: string[]) =>
  [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -0,0 +1,${String(lines.length)} @@`,
    ...lines,
  ].join('\n');

describe('findComments', () => {
  it('finds whole-line, block and trailing comments in added source lines', () => {
    const found = findComments(
      diff('src/app.ts', [
        '+// greet the user',
        '+export function greet(name: string) {',
        '+  /* build it */',
        '+  return `Hi ${name}`; // friendly',
        '+}',
        '+/**',
        '+ * Docs',
        '+ */',
      ]),
    );
    expect(found.map((f) => [f.line, f.text])).toEqual([
      [1, '// greet the user'],
      [3, '/* build it */'],
      [4, '// friendly'],
      [6, '/**'],
      [7, '* Docs'],
      [8, '*/'],
    ]);
    expect(found[0]?.file).toBe('src/app.ts');
  });

  it('ignores URLs, strings, directives, shebangs and non-code files', () => {
    expect(
      findComments(
        [
          diff('server.mjs', [
            '+#!/usr/bin/env node',
            "+const url = 'http://localhost:3000';",
            '+const re = "a // b";',
            '+const t = `file://${x}`;',
            '+// eslint-disable-next-line no-console',
            '+// @ts-expect-error untyped',
            '+const n = a / b;',
          ]),
          diff('README.md', ['+# Title', '+// not code']),
          diff('config.yaml', ['+# comment in yaml']),
          diff('node_modules/x/index.js', ['+// vendored']),
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('knows # comments in scripts and <!-- --> in markup, and counts lines through context', () => {
    const found = findComments(
      [
        diff('run.sh', ['+#!/bin/sh', '+# start it', '+node server.js']),
        [
          'diff --git a/index.html b/index.html',
          '--- a/index.html',
          '+++ b/index.html',
          '@@ -10,3 +10,4 @@',
          ' <body>',
          '-<p>old</p>',
          '+<!-- banner -->',
          '+<p>new</p>',
          ' </body>',
        ].join('\n'),
      ].join('\n'),
    );
    expect(found.map((f) => `${f.file}:${String(f.line)}`)).toEqual(['run.sh:2', 'index.html:11']);
  });
});
