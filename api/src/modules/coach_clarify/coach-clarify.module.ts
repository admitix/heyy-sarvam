import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClarifyUsageService } from './clarify-usage.service';
import { CoachClarifyController } from './coach-clarify.controller';
import { CoachClarifyService } from './coach-clarify.service';
import { CoachClarification } from './entity/coach-clarification.entity';
import { CoachLessonNote } from './entity/coach-lesson-note.entity';
import { ExplainBackController, ExplainBackService } from './explain-back';

/**
 * "Hey Coach": questions on a lesson, typed or spoken in the learner's language, answered on a blackboard with voice.
 * Tables from the migrations in src/migrations. Off unless CLARIFY_ENABLED=true.
 * "Explain it back" (explain-back.ts): a live voice call with a Sarvam Voice Agent. Off unless VOICE_AGENT_ENABLED=true.
 */
@Module({
    imports: [TypeOrmModule.forFeature([CoachClarification, CoachLessonNote])],
    controllers: [CoachClarifyController, ExplainBackController],
    providers: [CoachClarifyService, ClarifyUsageService, ExplainBackService],
    exports: [CoachClarifyService],
})
export class CoachClarifyModule {}
