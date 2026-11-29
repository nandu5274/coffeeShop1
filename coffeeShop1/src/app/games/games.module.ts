import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { GamesComponent } from './games.component';
import { TwoPlayerShellComponent } from './two-player-shell/two-player-shell.component';
import { AirHockeyGameComponent } from './air-hockey-game/air-hockey-game.component';
import { PingPongGameComponent } from './ping-pong-game/ping-pong-game.component';
import { SumoGameComponent } from './sumo-game/sumo-game.component';
import { SpinnerWarGameComponent } from './spinner-war-game/spinner-war-game.component';
import { TicTacToeGameComponent } from './tic-tac-toe-game/tic-tac-toe-game.component';
import { TugOfWarGameComponent } from './tug-of-war-game/tug-of-war-game.component';
import { SnakesGameComponent } from './snakes-game/snakes-game.component';
import { PenaltyKicksGameComponent } from './penalty-kicks-game/penalty-kicks-game.component';

const routes: Routes = [{ path: '', component: GamesComponent }];

@NgModule({
  declarations: [
    GamesComponent,
    TwoPlayerShellComponent,
    AirHockeyGameComponent,
    PingPongGameComponent,
    SumoGameComponent,
    SpinnerWarGameComponent,
    TicTacToeGameComponent,
    TugOfWarGameComponent,
    SnakesGameComponent,
    PenaltyKicksGameComponent
  ],
  imports: [SharedModule, RouterModule.forChild(routes)]
})
export class GamesModule {}
