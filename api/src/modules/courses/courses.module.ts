import { Module } from '@nestjs/common';
import { CoachClarifyModule } from '../coach_clarify/coach-clarify.module';
import { CourseGeneratorService } from './course-generator.service';
import { CourseNarrationService } from './course-narration.service';
import { CourseProgressService } from './course-progress.service';
import { CourseSpendService } from './course-spend.service';
import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';

/**
 * Courses on demand for heyy.coach: ask for any subject, get a course from beginner to advanced, with a tutor,
 * Hey Coach and weekly practice, in the learner's language. Tables from the migrations in src/migrations; the worker
 * (CourseGeneratorService) runs where crons run and writes the weeks.
 */
@Module({
    imports: [CoachClarifyModule],
    controllers: [CoursesController],
    providers: [
        CoursesService,
        CourseGeneratorService,
        CourseNarrationService,
        CourseProgressService,
        CourseSpendService,
    ],
    exports: [CoursesService],
})
export class CoursesModule {}
