import crypto from 'node:crypto';
import { db } from '../db.js';
import type { PublicUser, TournamentView } from '../types.js';

export interface TournamentCallbacks {
  onUpdate: (list: TournamentView[]) => void;
  onUserUpdated: (user: PublicUser) => void;
  onAnnounce: (text: string) => void;
  onFinished?: (t: TournamentView) => void;
}

export class TournamentManager {
  private cb: TournamentCallbacks;
  private ticker: NodeJS.Timeout;

  constructor(cb: TournamentCallbacks) {
    this.cb = cb;
    // Server-authoritative timer checks every second for expired tournaments
    this.ticker = setInterval(() => this.checkExpirations(), 1000);
  }

  public stop(): void {
    clearInterval(this.ticker);
  }

  public list(): TournamentView[] {
    return db.getTournaments(25);
  }

  public emitList(): void {
    this.cb.onUpdate(this.list());
  }

  public create(
    user: PublicUser,
    params: { title?: string; durationMin: number; startBank: number; buyIn?: number }
  ): { ok: true; tournament: TournamentView } | { ok: false; error: string } {
    if (user.isBanned) return { ok: false, error: 'Аккаунт заблокирован' };
    const durationMin = Math.round(params.durationMin);
    if (durationMin < 1 || durationMin > 180) return { ok: false, error: 'Длительность от 1 до 180 минут' };
    const startBank = Math.round(params.startBank);
    if (startBank < 500 || startBank > 1_000_000) return { ok: false, error: 'Стартовый банк от 500 до 1 000 000 ◈' };
    const buyIn = Math.max(0, Math.round(params.buyIn ?? 0));

    if (buyIn > 0) {
      const deb = db.debitBalance(user.id, buyIn, { wallet: 'main' });
      if (deb === null) return { ok: false, error: 'Недостаточно фишек на основном балансе для взноса' };
    }

    const id = `tr_${crypto.randomUUID().slice(0, 8)}`;
    const cleanTitle = (params.title ?? '').trim().slice(0, 32) || `Гонка ${durationMin} мин`;

    db.insertTournament({
      id,
      title: cleanTitle,
      hostId: user.id,
      hostName: user.displayName,
      durationSec: durationMin * 60,
      startBank,
      buyIn,
      prizePool: buyIn,
      status: 'lobby',
      startedAt: null,
      endsAt: null,
      createdAt: Date.now(),
    });
    db.addTournamentParticipant(id, user, startBank);

    const view = db.getTournamentById(id)!;
    this.cb.onUserUpdated(db.getUserById(user.id)!);
    this.emitList();
    this.cb.onAnnounce(
      `${user.displayName} создал турнир «${cleanTitle}» (${durationMin} мин, банк ${startBank.toLocaleString('ru-RU')} ◈${
        buyIn > 0 ? `, взнос ${buyIn.toLocaleString('ru-RU')} ◈` : ', вход свободный'
      })`
    );
    return { ok: true, tournament: view };
  }

  public join(user: PublicUser, tournamentId: string): { ok: true } | { ok: false; error: string } {
    if (user.isBanned) return { ok: false, error: 'Аккаунт заблокирован' };
    const t = db.getTournamentById(tournamentId);
    if (!t) return { ok: false, error: 'Турнир не найден' };
    if (t.status !== 'lobby') return { ok: false, error: 'Турнир уже начался или завершён' };
    if (t.participants.some((p) => p.userId === user.id)) return { ok: false, error: 'Вы уже в списке участников' };

    if (t.buyIn > 0) {
      const deb = db.debitBalance(user.id, t.buyIn, { wallet: 'main' });
      if (deb === null) return { ok: false, error: 'Недостаточно фишек на основном балансе для взноса' };
      db.updateTournamentState(tournamentId, { prizePool: t.prizePool + t.buyIn });
    }

    db.addTournamentParticipant(tournamentId, user, t.startBank);
    this.cb.onUserUpdated(db.getUserById(user.id)!);
    this.emitList();
    return { ok: true };
  }

  public leave(userId: string, tournamentId: string): { ok: true } | { ok: false; error: string } {
    const t = db.getTournamentById(tournamentId);
    if (!t) return { ok: false, error: 'Турнир не найден' };
    if (t.status !== 'lobby') return { ok: false, error: 'Нельзя выйти после старта' };
    const p = t.participants.find((x) => x.userId === userId);
    if (!p) return { ok: false, error: 'Вы не участвуете в этом турнире' };

    if (t.buyIn > 0) {
      db.creditBalance(userId, t.buyIn, { wallet: 'main' });
      db.updateTournamentState(tournamentId, { prizePool: Math.max(0, t.prizePool - t.buyIn) });
    }
    db.removeTournamentParticipant(tournamentId, userId);

    // If host left and no participants remain, cancel the lobby
    const updated = db.getTournamentById(tournamentId)!;
    if (updated.participants.length === 0) {
      db.updateTournamentState(tournamentId, { status: 'cancelled' });
    }
    this.cb.onUserUpdated(db.getUserById(userId)!);
    this.emitList();
    return { ok: true };
  }

  public start(actorId: string, tournamentId: string, force = false): { ok: true } | { ok: false; error: string } {
    const t = db.getTournamentById(tournamentId);
    if (!t) return { ok: false, error: 'Турнир не найден' };
    if (t.status !== 'lobby') return { ok: false, error: 'Турнир уже идёт или завершён' };
    if (!force && t.hostId !== actorId) return { ok: false, error: 'Запустить турнир может только создатель' };
    if (t.participants.length < 1) return { ok: false, error: 'Нет участников' };

    const now = Date.now();
    const endsAt = now + t.durationSec * 1000;
    db.updateTournamentState(tournamentId, { status: 'running', startedAt: now, endsAt });

    // Switch every participant automatically to their isolated tournament wallet
    for (const p of t.participants) {
      db.setActiveTournamentForUser(p.userId, tournamentId);
      const u = db.getUserById(p.userId);
      if (u) this.cb.onUserUpdated(u);
    }

    this.emitList();
    this.cb.onAnnounce(
      `Турнир «${t.title}» стартовал! Участников: ${t.participants.length} · Время: ${Math.round(
        t.durationSec / 60
      )} мин · Стартовый банк: ${t.startBank.toLocaleString('ru-RU')} ◈`
    );
    return { ok: true };
  }

  public switchWallet(userId: string, tournamentId: string | null): { ok: true; user: PublicUser } | { ok: false; error: string } {
    if (!tournamentId) {
      db.setActiveTournamentForUser(userId, null);
      const u = db.getUserById(userId)!;
      this.cb.onUserUpdated(u);
      return { ok: true, user: u };
    }
    const t = db.getTournamentById(tournamentId);
    if (!t || t.status !== 'running') return { ok: false, error: 'Турнир не активен' };
    if (!t.participants.some((p) => p.userId === userId)) return { ok: false, error: 'Вы не участник этого турнира' };

    db.setActiveTournamentForUser(userId, tournamentId);
    const u = db.getUserById(userId)!;
    this.cb.onUserUpdated(u);
    return { ok: true, user: u };
  }

  public cancel(actorId: string, tournamentId: string, force = false): { ok: true } | { ok: false; error: string } {
    const t = db.getTournamentById(tournamentId);
    if (!t) return { ok: false, error: 'Турнир не найден' };
    if (!force && t.hostId !== actorId) return { ok: false, error: 'Отменить турнир может только создатель' };
    if (t.status === 'finished' || t.status === 'cancelled') return { ok: false, error: 'Турнир уже завершён' };

    if (t.buyIn > 0) {
      for (const p of t.participants) {
        db.creditBalance(p.userId, t.buyIn, { wallet: 'main' });
      }
    }
    db.updateTournamentState(tournamentId, { status: 'cancelled' });
    db.clearActiveTournament(tournamentId);

    for (const p of t.participants) {
      const u = db.getUserById(p.userId);
      if (u) this.cb.onUserUpdated(u);
    }
    this.emitList();
    this.cb.onAnnounce(`Турнир «${t.title}» отменён (взносы возвращены)`);
    return { ok: true };
  }

  public finish(tournamentId: string): { ok: true; tournament: TournamentView } | { ok: false; error: string } {
    const t = db.getTournamentById(tournamentId);
    if (!t || t.status !== 'running') return { ok: false, error: 'Турнир не запущен' };

    const ranked = [...t.participants].sort((a, b) => b.balance - a.balance || b.wagered - a.wagered);
    const pot = t.prizePool;

    // Distribute prize pool if buy-ins exist (100% for 1-2 players, 60/30/10% for 3+)
    const shares =
      ranked.length >= 3 ? [0.6, 0.3, 0.1] : ranked.length === 2 ? [1.0, 0] : [1.0];

    ranked.forEach((p, idx) => {
      const prize = pot > 0 && idx < shares.length ? Math.round(pot * shares[idx]) : 0;
      db.setTournamentParticipantResult(tournamentId, p.userId, idx + 1, prize);
      if (prize > 0) {
        db.creditBalance(p.userId, prize, { wallet: 'main' });
      }
    });

    db.updateTournamentState(tournamentId, { status: 'finished', endsAt: Date.now() });
    db.clearActiveTournament(tournamentId);

    for (const p of ranked) {
      const u = db.getUserById(p.userId);
      if (u) this.cb.onUserUpdated(u);
    }

    const finished = db.getTournamentById(tournamentId)!;
    this.emitList();

    const champ = finished.participants[0];
    if (champ) {
      const sign = champ.profit >= 0 ? '+' : '';
      this.cb.onAnnounce(
        `Турнир «${t.title}» завершён! Победитель: ${champ.displayName} (${sign}${champ.profit.toLocaleString(
          'ru-RU'
        )} ◈${champ.prizeWon > 0 ? `, приз +${champ.prizeWon.toLocaleString('ru-RU')} ◈` : ''})`
      );
    }
    this.cb.onFinished?.(finished);
    return { ok: true, tournament: finished };
  }

  private checkExpirations(): void {
    const now = Date.now();
    for (const t of db.getRunningTournamentIds()) {
      if (t.endsAt && now >= t.endsAt) {
        this.finish(t.id);
      }
    }
  }
}
