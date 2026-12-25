import { BoulderAscentSession } from '../models/boulder-ascent-session';

export interface BoulderAscentRepositoryPort {
  load(sessionId: string): Promise<BoulderAscentSession | null>;
  save(session: BoulderAscentSession): Promise<void>;
}

export interface CompensatableCommand<TResult> {
  execute(): Promise<TResult>;
  compensate(reason: string): Promise<void>;
}

export interface SagaStepResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  compensatingKey?: string;
}
