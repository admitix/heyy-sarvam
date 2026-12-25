import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Clarification } from '../../../core/coach_clarify/board/board';

/**
 * One generated "Hey Coach" clarification: the board plan, the spoken script and its audio clips, for one lesson.
 * Shared: a later learner whose question it fully answers (embedding search, then the matcher model) replays it at no
 * model or voice cost. `status`:
 *   published - passed the reviewer; any learner on this lesson may get it
 *   private   - served to the learner who asked, but the reviewer did not pass it for sharing
 *   retired   - learners down-voted it; never served again
 * The embedding column is halfvec(768) and is read and written with raw SQL only (TypeORM has no pgvector type).
 */
@Entity('coach_clarifications')
@Index(['lesson_key', 'status'])
export class CoachClarification {
    @PrimaryGeneratedColumn('uuid')
    id: string;
    @Column({ type: 'varchar', length: 200 })
    lesson_key: string;
    @Column({ type: 'varchar', length: 120, nullable: true })
    chapter_id: string | null;
    /** The guard's self-contained rewrite of the first question; what the embedding is of. */
    @Column({ type: 'text' })
    question: string;
    @Column({ type: 'jsonb' })
    board: Clarification;
    @Column({ type: 'varchar', length: 60 })
    voice: string;
    @Column({ type: 'varchar', length: 20, default: 'published' })
    status: 'published' | 'private' | 'retired';
    @Column({ type: 'jsonb', nullable: true })
    review: Record<string, unknown> | null;
    @Column({ type: 'jsonb', nullable: true })
    cost: Record<string, unknown> | null;
    @Column({ type: 'varchar', length: 80 })
    model: string;
    @Column({ type: 'int', default: 0 })
    hit_count: number;
    @Column({ type: 'int', default: 0 })
    helpful_up: number;
    @Column({ type: 'int', default: 0 })
    helpful_down: number;
    @Column({ type: 'uuid', nullable: true })
    created_by: string | null;
    @CreateDateColumn({ type: 'timestamp' })
    created_at: Date;
    @UpdateDateColumn({ type: 'timestamp' })
    updated_at: Date;
}
