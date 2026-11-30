import { targetOverrideFromEnv } from './eval-target-option';

describe('targetOverrideFromEnv (agents-evals R252)', () => {
  it.each([[{}], [{ EVAL_TARGET: '' }], [{ EVAL_TARGET: '   ' }]])(
    'reads %j as no override (the set’s own target)',
    (env) => {
      expect(targetOverrideFromEnv(env)).toEqual({});
    },
  );

  it.each([
    'insights-analyst',
    'query-explainer',
    'avery-michael-workflow',
  ] as const)('takes %s, trimmed', (target) => {
    expect(targetOverrideFromEnv({ EVAL_TARGET: ` ${target} ` })).toEqual({
      target,
    });
  });

  it.each(['site-reviewer', 'assistant', 'data-readiness'])(
    'refuses %s, naming the ones it takes (Emily and Sarah were removed)',
    (value) => {
      expect(targetOverrideFromEnv({ EVAL_TARGET: value })).toEqual({
        error: `Unknown EVAL_TARGET "${value}"; use insights-analyst, query-explainer or avery-michael-workflow`,
      });
    },
  );
});
