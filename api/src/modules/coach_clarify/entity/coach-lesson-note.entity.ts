import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { CoachClarification } from './coach-clarification.entity';

/**
 * A learner's notes on a lesson page: every question they asked "Hey Coach" (kind clarification, pointing at the
 * clarification they got, generated or reused) and anything they typed themselves (kind text). Declined questions
 * are kept as kind declined for tuning the guard, and never shown. Hidden notes have deleted_at set.
 */
@Entity('coach_lesson_notes')
@Index(['coach_user_id', 'lesson_key', 'created_at'])
export class CoachLessonNote {
    @PrimaryGeneratedColumn('uuid')
    id: string;
    @Column({ type: 'uuid' })
    coach_user_id: string;
    @Column({ type: 'varchar', length: 200 })
    lesson_key: string;
    @Column({ type: 'varchar', length: 120, nullable: true })
    chapter_id: string | null;
    @Column({ type: 'varchar', length: 20 })
    kind: 'clarification' | 'text' | 'declined';
    /** What the learner said (transcript) or typed. */
    @Column({ type: 'text' })
    text: string;
    @Column({ type: 'uuid', nullable: true })
    clarification_id: string | null;
    @ManyToOne(() => CoachClarification, { onDelete: 'SET NULL', nullable: true })
    @JoinColumn({ name: 'clarification_id' })
    clarification: CoachClarification | null;
    @Column({ type: 'boolean', default: false })
    reused: boolean;
    @Column({ type: 'jsonb', nullable: true })
    meta: Record<string, unknown> | null;
    @Column({ type: 'boolean', nullable: true })
    helpful: boolean | null;
    @CreateDateColumn({ type: 'timestamp' })
    created_at: Date;
    @Column({ type: 'timestamp', nullable: true })
    deleted_at: Date | null;
}
