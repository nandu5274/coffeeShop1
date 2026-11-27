import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { StaffSharedModule } from '../shared/staff-shared.module';
import { DashboardComponent } from './dashboard.component';

const routes: Routes = [{ path: '', component: DashboardComponent }];

@NgModule({
  declarations: [DashboardComponent],
  imports: [StaffSharedModule, RouterModule.forChild(routes)]
})
export class DashboardModule {}
