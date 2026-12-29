import { agencyName } from './exchange';

/** Кабинеты учебного стенда. Список для навигации, полномочия приходят от сервера. */
export const DEMO_SEATS = [
  ['FINANCE', 'minfin', 'Создаёт план и выбирает проекты'],
  ['SCIENCE', 'minnauki', 'Подтверждает резерв'],
  ['HEALTH', 'minzdrav', 'Проверяет охват пациентов'],
  ['EDU', 'minobr', 'Оценивает готовность и поставки'],
  ['LABOUR', 'mintrud', 'Проверяет занятость и пересечения групп'],
  ['TREASURY', 'kazna', 'Проверяет источники и проводит платежи'],
  ['BANK', 'cb', 'Сообщает ставку'],
  ['COURTS', 'sud', 'Передаёт статистику споров'],
  ['NORTH', 'sever', 'Подтверждает сроки поставки'],
  ['SOUTH', 'yug', 'Уточняет софинансирование'],
  ['FUND', 'fond', 'Сообщает капитал фонда'],
  ['EMERGENCY', 'mchs', 'Оценивает потери и резервы'],
  ['CONTROL', 'kontrol', 'Сверяет расчёт перед утверждением'],
  ['GOVERNMENT', 'pravo', 'Согласует план и изменения связей'],
  ['PARLIAMENT', 'parlament', 'Утверждает пределы'],
  ['FINANCE', 'ministr', 'Подписывает роспись'],
].map(([agency, login, role]) => ({
  agency,
  login,
  role,
  title: login === 'ministr' ? 'Руководитель Минфина' : agencyName(agency),
}));
