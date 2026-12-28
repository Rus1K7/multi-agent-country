import { ruleFor } from '../data/rules';
import { Icon, InfoNote, Modal } from './ui';

export function RuleDialog({
  ruleId,
  onClose,
}: {
  ruleId: string | null;
  onClose: () => void;
}) {
  if (!ruleId) return null;
  const rule = ruleFor(ruleId);
  if (!rule) {
    return (
      <Modal title="Основание проверки" onClose={onClose}>
        <InfoNote tone="warning">В справочнике калькулятора нет правила с кодом {ruleId}.</InfoNote>
      </Modal>
    );
  }
  return (
    <Modal title={rule.name} kicker={'Правило Нордгарда · ' + rule.modelRef} onClose={onClose}>
      <p className="dialog-text">{rule.explanation}</p>
      <div className="rule-section">
        <h3>Пример расчёта</h3>
        <p>{rule.example}</p>
      </div>
      <div className="rule-section">
        <h3>Правовой ориентир</h3>
        <p>{rule.principle}</p>
        <a
          className="text-link"
          href={rule.source.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={rule.source.title + ' (открыть в новой вкладке)'}
        >
          {rule.source.title}
          <Icon name="external" size={15} />
        </a>
      </div>
      <p className="rule-footnote">
        <Icon name="info" size={15} />
        Формула и числовые условия заданы учебной моделью Нордгарда. Ссылка приведена для сравнения.
      </p>
    </Modal>
  );
}
