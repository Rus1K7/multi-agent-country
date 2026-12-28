import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RuleDialog } from '../components/RuleDialog';
import { ruleFor } from '../data/rules';

const references = {
  alpha_cash: 'БК РФ, статья 217.1, пункт 1',
  alpha_capacity: '172-ФЗ, статья 7, части 9 и 10',
  alpha_resource_gap: '172-ФЗ, статья 7, части 9 и 10',
  alpha_budget_gap: 'БК РФ, статья 33',
  beta_service_min: 'БК РФ, статья 69.2, пункт 1',
  beta_project_limit: 'БК РФ, статья 184.1, пункт 3',
  beta_source: 'БК РФ, статья 38',
  beta_no_feasible: '172-ФЗ, статья 7, части 9 и 10',
  beta_selection: 'БК РФ, статья 34',
  beta_tie: 'БК РФ, статья 34',
};

function render(ruleId: string) {
  return renderToStaticMarkup(createElement(RuleDialog, { ruleId, onClose: () => {} }));
}

describe('Правовые ориентиры калькулятора', () => {
  it.each(Object.entries(references))('%s показывает статью и отделяет пример от источника', (code, title) => {
    const rule = ruleFor(code)!;
    expect(rule.source.title).toBe(title);
    expect(rule.source.url).toMatch(/^https:\/\/www\.consultant\.ru\/document\/cons_doc_LAW_\d+\/[a-f0-9]{40}\/$/);
    const html = render(code);
    expect(html).toContain(rule.example);
    expect(html).toContain(rule.principle);
    expect(html).toContain('учебной моделью');
    expect(html).toContain('href="' + rule.source.url + '"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('поддерживает прежние коды дефицита', () => {
    expect(ruleFor('alpha_budget')).toBe(ruleFor('alpha_budget_gap'));
    expect(ruleFor('alpha_resource')).toBe(ruleFor('alpha_resource_gap'));
  });

  it('не показывает случайную статью для неизвестного кода', () => {
    expect(render('unknown')).not.toContain('href=');
    expect(ruleFor('constructor')).toBeUndefined();
  });
});
