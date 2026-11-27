import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { StaffSharedModule } from '../shared/staff-shared.module';
import { CounterCapComponent } from './counter-cap.component';

const routes: Routes = [{ path: '', component: CounterCapComponent }];

@NgModule({
  declarations: [CounterCapComponent],
  imports: [StaffSharedModule, RouterModule.forChild(routes)]
})
export class CounterCapModule {}
