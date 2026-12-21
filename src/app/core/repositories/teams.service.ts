import { TeamSummary } from '../models';

export abstract class TeamsService {
  abstract getMyTeam(eventId: number): Promise<TeamSummary | null>;
  abstract create(eventId: number, name: string): Promise<TeamSummary>;
  abstract join(eventId: number, code: string): Promise<TeamSummary>;
  abstract rename(teamId: number, name: string): Promise<TeamSummary>;
  abstract rotateCode(teamId: number): Promise<string>;
  abstract transferCaptain(teamId: number, targetUserId: string): Promise<TeamSummary>;
  abstract leave(teamId: number): Promise<void>;
}
