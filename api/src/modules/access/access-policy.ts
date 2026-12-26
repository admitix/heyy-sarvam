import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { DataSource } from 'typeorm';

/**
 * Who may open what. Public modules ask an AccessPolicy (injected as ACCESS_POLICY) and never know whether accounts
 * and billing exist. Without them (OpenAccessPolicy) every lesson, Hey Coach and practice are open to the anonymous
 * learner; the private account and billing modules replace the policy with sign-in and Pro rules.
 */
export const ACCESS_POLICY = Symbol('ACCESS_POLICY');

/** Why a viewer can't open a lesson, or null when they can. */
export type LessonLock = null | 'writing' | 'signin' | 'pro';
export type Viewer = { account: boolean; pro: boolean };

/** Who is asking, as every learner-keyed service reads it (`request.coachUser`). `account` is true for an account. */
export type CoachPrincipal = { id: string; account: boolean; email?: string };

/** An account session on a request: the account, or why there is none. */
export type SessionCheck =
    | { ok: true; id: string; email: string; via: 'bearer' | 'cookie' }
    | { ok: false; reason: 'none' | 'expired' | 'type' };

export interface AccessPolicy {
    /** True when learners have accounts; false when everyone is an anonymous learner. */
    readonly accounts: boolean;
    /** The account session on this request (cookie or Bearer). May refresh the session cookie on `res`. */
    session(req: Request, res?: Response): Promise<SessionCheck>;
    /** Is this learner id an account? */
    hasAccount(learnerId: string): Promise<boolean>;
    /** Makes sure the account's learner row exists. */
    ensureLearner(id: string): Promise<void>;
    isPro(userId: string): Promise<boolean>;
    /** Does this week of a course need Pro? */
    needsPro(week: number): boolean;
    lessonLock(lesson: { status: string; week: number; n: number }, viewer: Viewer): LessonLock;
    /** The HTTP status of a refusal. */
    lockStatus(lock: Exclude<LessonLock, null>): number;
    lockMessage(lock: Exclude<LessonLock, null>): string;
    /** Said when a week needs Pro. */
    readonly proMessage: string;
    /** The week of a course lesson key ("c-<slug>/w<week>-<lesson>"), or null for any other key. */
    lessonKeyWeek(key: string): number | null;
}

/** No accounts and no billing: every ready lesson is open, nothing needs Pro. */
@Injectable()
export class OpenAccessPolicy implements AccessPolicy {
    readonly accounts = false;
    readonly proMessage = 'This is not available.';

    constructor(@InjectDataSource() private readonly db: DataSource) {}

    async session(_req?: Request, _res?: Response): Promise<SessionCheck> {
        return { ok: false, reason: 'none' };
    }

    async hasAccount(_learnerId: string): Promise<boolean> {
        return false;
    }

    async ensureLearner(id: string): Promise<void> {
        await this.db.query('INSERT INTO learners (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
    }

    async isPro(_userId: string): Promise<boolean> {
        return true;
    }

    needsPro(_week: number): boolean {
        return false;
    }

    lessonLock(lesson: { status: string; week: number; n: number }, _viewer: Viewer): LessonLock {
        return lesson.status === 'ready' ? null : 'writing';
    }

    lockStatus(lock: Exclude<LessonLock, null>): number {
        if (lock === 'signin') return HttpStatus.UNAUTHORIZED;
        if (lock === 'pro') return HttpStatus.PAYMENT_REQUIRED;
        return HttpStatus.NOT_FOUND;
    }

    lockMessage(lock: Exclude<LessonLock, null>): string {
        return lock === 'writing' ? 'No such lesson.' : this.proMessage;
    }

    lessonKeyWeek(key: string): number | null {
        const m = /^c-[a-z0-9-]+\/w(\d{1,2})-[a-z0-9-]+$/.exec(key ?? '');
        return m ? Number(m[1]) : null;
    }
}
