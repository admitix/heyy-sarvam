import { Global, Module } from '@nestjs/common';
import { LearnerGuard, LearnerThrottlerGuard, OptionalLearnerGuard } from './learner.guard';

@Global()
@Module({
    providers: [LearnerGuard, OptionalLearnerGuard, LearnerThrottlerGuard],
    exports: [LearnerGuard, OptionalLearnerGuard, LearnerThrottlerGuard],
})
export class LearnerModule {}
