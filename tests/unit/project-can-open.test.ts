import { describe, expect, test } from 'bun:test'
import { canOpenProject } from '../../src/lib/project-lock-tone'

describe('canOpenProject', () => {
  test('system admin may open a locked project', () => {
    expect(canOpenProject({ locked: true }, true)).toBe(true)
  })
  test('non-admin may not open a locked project', () => {
    expect(canOpenProject({ locked: true }, false)).toBe(false)
  })
  test('non-admin may open an unlocked project', () => {
    expect(canOpenProject({ locked: false }, false)).toBe(true)
  })
  test('missing lock is treated as unlocked', () => {
    expect(canOpenProject(undefined, false)).toBe(true)
    expect(canOpenProject(null, false)).toBe(true)
  })
})
