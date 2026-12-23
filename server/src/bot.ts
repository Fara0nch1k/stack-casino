import { config } from './config.js';
import { db } from './db.js';
import { pickAvatarColor } from './auth.js';
import type { DuelRoom, FeedItem } from './types.js';

interface TgUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string; last_name?: string; username?: string };
    text?: string;
  };
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString('ru-RU');
}

const GAME_NAMES: Record<string, string> = {
  crash: 'Crash',
  roulette: 'Рулетка',
  duels: 'Дуэли',
  mines: 'Сапёр',
  plinko: 'Plinko',
  blackjack: 'Блэкджек',
  slots: 'Слоты',
  dice: 'Кости',
  tower: 'Башня',
  wheel: 'Колесо',
  hilo: 'Hi-Lo',
  cases: 'Кейсы',
  keno: 'Кено',
};

export class TelegramBot {
  private running = false;
  private offset = 0;

  private async call<T = unknown>(method: string, body: Record<string, unknown>): Promise<T | null> {
    if (!config.botToken) return null;
    try {
      const res = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
      if (!data.ok) {
        console.warn(`[tg-bot] ${method} failed:`, data.description);
        return null;
      }
      return data.result ?? null;
    } catch (err) {
      console.warn(`[tg-bot] ${method} error:`, (err as Error).message);
      return null;
    }
  }

  public async start(): Promise<void> {
    if (!config.botToken) {
      console.log('[tg-bot] BOT_TOKEN не задан — бот работает в локальном веб-режиме (dev).');
      return;
    }
    this.running = true;
    const me = await this.call<{ username: string }>('getMe', {});
    if (!me) {
      console.warn('[tg-bot] Не удалось подключиться к Telegram API. Проверьте BOT_TOKEN.');
      this.running = false;
      return;
    }
    console.log(`[tg-bot] Запущен @${me.username}`);

    await this.call('setMyCommands', {
      commands: [
        { command: 'start', description: 'Открыть закрытый клуб STACK' },
        { command: 'balance', description: 'Мой баланс и статистика' },
        { command: 'bonus', description: 'Забрать ежедневный бонус' },
        { command: 'top', description: 'Таблица лидеров' },
        { command: 'duel', description: 'Открытые PvP-дуэли' },
        { command: 'help', description: 'Список команд' },
      ],
    });

    if (config.webappUrl.startsWith('https://')) {
      await this.call('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'Играть',
          web_app: { url: config.webappUrl },
        },
      });
    }

    this.pollLoop();
  }

  public stop(): void {
    this.running = false;
  }

  private async pollLoop(): Promise<void> {
    while (this.running) {
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${config.botToken}/getUpdates?timeout=25&offset=${this.offset}`
        );
        const data = (await res.json()) as { ok: boolean; result?: TgUpdate[] };
        if (data.ok && Array.isArray(data.result)) {
          for (const upd of data.result) {
            this.offset = upd.update_id + 1;
            await this.handleUpdate(upd);
          }
        }
      } catch {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }

  private buildOpenMarkup(chatType: string): Record<string, unknown> | undefined {
    if (!config.webappUrl.startsWith('https://')) return undefined;
    if (chatType === 'private') {
      return {
        inline_keyboard: [[{ text: 'Открыть клуб STACK', web_app: { url: config.webappUrl } }]],
      };
    }
    return {
      inline_keyboard: [[{ text: 'Открыть клуб STACK', url: config.webappUrl }]],
    };
  }

  private async handleUpdate(upd: TgUpdate): Promise<void> {
    const msg = upd.message;
    if (!msg?.text || !msg.from) return;

    const tgId = String(msg.from.id);
    const displayName =
      [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ').trim() ||
      msg.from.username ||
      `Игрок ${tgId.slice(-4)}`;
    const username = msg.from.username ? `@${msg.from.username}` : `id${tgId.slice(-5)}`;
    const user = db.upsertTelegramUser(tgId, username, displayName, pickAvatarColor(tgId));

    const cmd = msg.text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
    const replyMarkup = this.buildOpenMarkup(msg.chat.type);

    const send = (text: string) =>
      this.call('sendMessage', {
        chat_id: msg.chat.id,
        text,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });

    if (cmd === '/start') {
      await send(
        `<b>STACK — закрытый клуб для своих</b>\n\n` +
          `Привет, <b>${escapeHtml(user.displayName)}</b>.\n` +
          `Баланс: <code>${fmt(user.balance)} ◈</code>\n\n` +
          `Все столы, раунды, чат и дуэли синхронизированы в реальном времени. Валюта виртуальная — только азарт и рейтинг среди друзей.\n\n` +
          `Игры: Crash · Рулетка · PvP Дуэли · Сапёр · Plinko · Блэкджек · Слоты · Кости`
      );
      return;
    }

    if (cmd === '/balance') {
      const profit = user.won - user.wagered;
      await send(
        `<b>Профиль: ${escapeHtml(user.displayName)}</b>\n` +
          `Баланс: <code>${fmt(user.balance)} ◈</code>\n` +
          `Оборот: <code>${fmt(user.wagered)} ◈</code>\n` +
          `Профит: <code>${profit >= 0 ? '+' : ''}${fmt(profit)} ◈</code>\n` +
          `Лучший занос: <code>${fmt(user.biggestWin)} ◈</code> (${user.biggestMult.toFixed(2)}x)`
      );
      return;
    }

    if (cmd === '/bonus') {
      const res = db.claimDailyBonus(user.id);
      if (res.ok) {
        await send(`Забрали ежедневный бонус: <b>+${fmt(res.amount)} ◈</b>\nНовый баланс: <code>${fmt(res.balance)} ◈</code>`);
      } else {
        const mins = Math.max(1, Math.ceil((res.nextAt - Date.now()) / 60000));
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        await send(`Бонус уже получен. Следующий через <b>${h}ч ${m}м</b>.`);
      }
      return;
    }

    if (cmd === '/top') {
      const top = db.getLeaderboard('balance').slice(0, 10);
      const lines = top.map(
        (u, i) => `${i + 1}. <b>${escapeHtml(u.displayName)}</b> — <code>${fmt(u.balance)} ◈</code>`
      );
      await send(`<b>Топ балансов STACK</b>\n\n${lines.join('\n')}`);
      return;
    }

    if (cmd === '/duel') {
      const open = db.getRecentDuels(20).filter((d) => d.status === 'open');
      if (open.length === 0) {
        await send(`Сейчас нет открытых PvP-дуэлей. Создайте вызов прямо в приложении!`);
        return;
      }
      const lines = open.map(
        (d) =>
          `• <b>${escapeHtml(d.creatorName)}</b> — <code>${fmt(d.amount)} ◈</code> (${
            d.creatorSide === 'heads' ? 'Орёл' : 'Решка'
          })`
      );
      await send(`<b>Открытые дуэли</b>\n\n${lines.join('\n')}`);
      return;
    }

    if (cmd === '/help') {
      await send(
        `<b>Команды STACK</b>\n` +
          `/start — открыть клуб\n` +
          `/balance — баланс и статистика\n` +
          `/bonus — забрать бонус\n` +
          `/top — рейтинг друзей\n` +
          `/duel — активные дуэли`
      );
    }
  }

  public async notifyText(text: string): Promise<void> {
    if (!config.botToken || !config.groupChatId) return;
    await this.call('sendMessage', {
      chat_id: config.groupChatId,
      parse_mode: 'HTML',
      text: escapeHtml(text),
    });
  }

  public async notifyBigWin(item: FeedItem): Promise<void> {
    if (!config.botToken || !config.groupChatId) return;
    if (item.multiplier < 8 && item.payout - item.bet < 5000) return;
    await this.call('sendMessage', {
      chat_id: config.groupChatId,
      parse_mode: 'HTML',
      text:
        `<b>Крупный занос в ${GAME_NAMES[item.game] ?? item.game}</b>\n` +
        `${escapeHtml(item.displayName)}: <code>+${fmt(item.payout - item.bet)} ◈</code> ` +
        `(${item.multiplier.toFixed(2)}x со ставки ${fmt(item.bet)} ◈)`,
    });
  }

  public async notifyDuelCreated(duel: DuelRoom): Promise<void> {
    if (!config.botToken || !config.groupChatId) return;
    await this.call('sendMessage', {
      chat_id: config.groupChatId,
      parse_mode: 'HTML',
      text:
        `<b>Новый вызов на дуэль!</b>\n` +
        `${escapeHtml(duel.creatorName)} ставит <code>${fmt(duel.amount)} ◈</code> на ` +
        `<b>${duel.creatorSide === 'heads' ? 'Орла' : 'Решку'}</b>. Кто примет?`,
    });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
