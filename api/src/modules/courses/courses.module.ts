import { Module } from '@nestjs/common';
import { CoachClarifyModule } from '../coach_clarify/coach-clarify.module';
import { CourseGeneratorService } from './course-generator.service';
import { CourseJourneyController, CourseJourneyService } from './course-journey';
import { CourseNarrationService } from './course-narration.service';
import { CourseProgressService } from './course-progress.service';
import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';

/**
 * Courses on demand for heyy.coach: ask for any subject, get a course from beginner to advanced, with a tutor,
 * Hey Coach and weekly practice, in the learner's language, around the learner's own goal (course-journey.ts). Tables from the migrations in src/migrations; the worker
 * (CourseGeneratorService) runs where crons run and writes each lesson when a learner reaches it.
 */
@Module({
    imports: [CoachClarifyModule],
    controllers: [CoursesController, CourseJourneyController],
    providers: [
        CoursesService,
        CourseGeneratorService,
        CourseNarrationService,
        CourseProgressService,
        CourseJourneyService,
    ],
    exports: [CoursesService],
})
export class CoursesModule {}
