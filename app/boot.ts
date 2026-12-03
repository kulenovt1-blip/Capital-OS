/** Сборка приложения из экранов (D81): 5 пунктов нижней панели (в простом режиме 4, D7) и подэкраны «Ещё». */
import { addRoute, start } from './main';
import { renderExamples } from './screens/examples';
import { initPersistence } from './protect';
import { getState } from './store';
import { ov } from './ctx';
import { isSimpleMode } from '../engine/index';
import { renderOverview } from './screens/overview';
import { renderToday, stepChip } from './screens/today';
import { renderGoals } from './screens/goals';
import { renderIncome } from './screens/income';
import { renderArrived } from './screens/arrived';
import { renderForecastSimple } from './screens/forecast-simple';
import { renderStart } from './screens/start';
import { renderBaskets } from './screens/baskets';
import { renderPortrait } from './screens/portrait';
import { renderForecast } from './screens/forecast';
import { renderMore, renderPrefs } from './screens/more';
import { renderHelp } from './screens/help';
import { maybeShowWhatsNew } from './whatsnew';
import { renderMonths } from './screens/monthly';
import { renderView } from './screens/view';
import { renderImport } from './screens/import';
import { renderManual } from './screens/manual';
import { renderClasses } from './screens/classes';
import { renderSetup } from './screens/setup';
import { renderPosition } from './screens/position';
import { renderPath } from './screens/path';
import { checkPath } from './path';
import { needsUnlock, showLock } from './lock';
import { renderAccounts, renderAdvanced, renderBackup, renderDebts, renderIncomes, renderInstall, renderRare } from './screens/settings';

// простой режим с данными — «Сегодня» (D7); без данных — прежний пустой экран «Обзора» с загрузкой бэкапа
addRoute({ path: 'overview', title: 'Обзор', simpleTitle: 'Сегодня', nav: 'overview', chip: stepChip, render: () => (isSimpleMode(getState().settings) && ov().hasData ? renderToday() : renderOverview()) });
addRoute({ path: 'goals', title: 'Цели', nav: 'goals', parent: 'more', render: () => renderGoals() });
addRoute({ path: 'income', title: 'Пришли деньги', nav: 'more', parent: 'more', render: (r) => renderArrived(r) });
addRoute({ path: 'income-more', title: 'Другие способы', nav: 'more', parent: 'income', render: (r) => renderIncome(r) });
addRoute({ path: 'forecast', title: 'Прогноз', nav: 'forecast', simpleParent: 'more', render: (r) => renderForecastSimple(r) });
addRoute({ path: 'forecast-more', title: 'Хуже или лучше', nav: 'forecast', parent: 'forecast', render: (r) => renderForecast(r) });
addRoute({ path: 'start', title: 'Настроим за минуту', nav: 'overview', lock: true, render: (r, sec) => renderStart(r, sec) });
addRoute({ path: 'baskets', title: 'Раскладка трат', nav: 'more', parent: 'more', render: (r) => renderBaskets(r) });
addRoute({ path: 'portrait', title: 'Портрет', nav: 'portrait', render: () => renderPortrait() });
addRoute({ path: 'position', title: 'Финансовый профиль', simpleTitle: 'План', nav: 'position', render: () => renderPosition() });
addRoute({ path: 'path', title: 'Пройденный путь', nav: 'position', parent: 'position', simpleParent: 'position', render: (r) => renderPath(r) });
addRoute({ path: 'more', title: 'Ещё', nav: 'more', render: () => renderMore() });
addRoute({ path: 'setup', title: 'Настроим за 5 минут', nav: 'more', parent: 'more', lock: true, render: (r, sec) => renderSetup(r, sec) });
addRoute({ path: 'months', title: 'Итоги месяцев', nav: 'more', parent: 'more', render: () => renderMonths() });
addRoute({ path: 'examples', title: 'На примере', nav: 'more', parent: 'more', render: () => renderExamples() });
addRoute({ path: 'help', title: 'Как пользоваться', nav: 'more', parent: 'more', render: () => renderHelp() });
addRoute({ path: 'prefs', title: 'Настройки', nav: 'more', parent: 'more', render: () => renderPrefs() });
addRoute({ path: 'import', title: 'Импорт', nav: 'more', parent: 'more', render: (r) => renderImport(r) });
// D239: ручной старт без истории — вход для человека, у которого ещё нет бэкапа
addRoute({ path: 'manual', title: 'Заполнить вручную', nav: 'more', parent: 'more', render: (_r, sec) => renderManual(sec) });
addRoute({ path: 'markup', title: 'Разметка', nav: 'more', parent: 'more', render: (r, sec) => renderClasses(r, sec) });
addRoute({ path: 'accounts', title: 'Счета', nav: 'more', parent: 'more', render: (_r, sec) => renderAccounts(sec) });
addRoute({ path: 'incomes', title: 'Доходы', nav: 'more', parent: 'more', render: () => renderIncomes() });
addRoute({ path: 'debts', title: 'Долги и рассрочки', nav: 'more', parent: 'more', render: () => renderDebts() });
addRoute({ path: 'backup', title: 'Бэкап', nav: 'more', parent: 'more', render: () => renderBackup() });
addRoute({ path: 'view', title: 'Вид', nav: 'more', parent: 'prefs', render: (r) => renderView(r) });
addRoute({ path: 'install', title: 'Установить', nav: 'more', parent: 'prefs', render: () => renderInstall() });
addRoute({ path: 'rare', title: 'Редкое', nav: 'more', parent: 'prefs', render: (_r, sec) => renderRare(sec) });
addRoute({ path: 'advanced', title: 'Для продвинутых', nav: 'more', parent: 'prefs', render: (_r, sec) => renderAdvanced(sec) });
void initPersistence();
void start().then(() => {
  // код на вход (D231) — до всего остального: окна и подсказки не всплывают поверх экрана входа
  if (needsUnlock()) {
    showLock(() => {
      maybeShowWhatsNew();
      void checkPath();
    });
    return;
  }
  maybeShowWhatsNew();
  void checkPath();
});
