import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { DmenuComponent } from './dmenu.component';

const routes: Routes = [{ path: '', component: DmenuComponent }];

@NgModule({
  declarations: [DmenuComponent],
  imports: [SharedModule, RouterModule.forChild(routes)]
})
export class DmenuModule {}
