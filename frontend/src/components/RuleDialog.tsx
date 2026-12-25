import { RULES } from '../data/rules';
import { Badge, Icon, InfoNote, Modal } from './ui';

export function RuleDialog({
  ruleId,
  onClose,
}: {
  ruleId: string | null;
  onClose: () => void;
}) {
  if (!ruleId) return null;
  const rule = RULES[ruleId];
  if (!rule) {
    return (
      <Modal title="Основание проверки" onClose={onClose} size="lg">
        <InfoNote tone="warning">
          Для правила {ruleId} формулировка ещё не передана. Основание уточняется.
        </InfoNote>
      </Modal>
    );
  }
  return (
    <Modal
      title={rule.name}
      kicker="Правило Нордгарда"
      onClose={onClose}
      size="lg"
      footer={
        <button type="button" className="btn btn--ghost btn--md" onClick={onClose}>
          Закрыть
        </button>
      }
    >
      <div className="rule-meta">
        <Badge tone="info">{rule.modelRef}</Badge>
        <Badge tone="warning">Основание уточняется</Badge>
      </div>
      <p className="dialog-text">{rule.explanation}</p>
      <div className="rule-section">
        <h3>Связь с расчётом</h3>
        <p>{rule.relation}</p>
      </div>
      <div className="rule-section">
        <h3>Заимствованный принцип</h3>
        <p>{rule.borrowedPrinciple}</p>
      </div>
      <div className="rule-section">
        <h3>Правовой источник</h3>
        <p>{rule.legalSource}</p>
      </div>
      <InfoNote tone="warning" title="Статус формулировки">
        Текст правила Нордгарда сверен с моделью, но правовой аналог из «Законы.pdf» команде не
        передан. До согласования правовой части в интерфейсе показывается «Основание уточняется».
      </InfoNote>
      <p className="rule-footnote">
        <Icon name="info" size={15} />
        Это учебное правило. Оно не заменяет нормативный акт и не является юридическим заключением.
      </p>
    </Modal>
  );
}
