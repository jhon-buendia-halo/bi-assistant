import { targetOverrideFromEnv } from './eval-target-option';

describe('targetOverrideFromEnv (agents-evals R252)', () => {
  it.each([[{}], [{ EVAL_TARGET: '' }], [{ EVAL_TARGET: '   ' }]])(
    'reads %j as no override (the set’s own target)',
    (env) => {
      expect(targetOverrideFromEnv(env)).toEqual({});
    },
  );

  it.each([
    'assistant',
    'insights-analyst',
    'query-explainer',
    'data-readiness',
  ] as const)('takes %s, trimmed', (target) => {
    expect(targetOverrideFromEnv({ EVAL_TARGET: ` ${target} ` })).toEqual({
      target,
    });
  });

  it('refuses any other target, naming the ones it takes', () => {
    expect(targetOverrideFromEnv({ EVAL_TARGET: 'site-reviewer' })).toEqual({
      error:
        'Unknown EVAL_TARGET "site-reviewer"; use assistant or insights-analyst or query-explainer or data-readiness',
    });
  });
});
