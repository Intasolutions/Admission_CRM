from django.urls import path
from .views import (
    LeadViewSet, LeadStageViewSet, PipelineViewSet, PipelineFieldViewSet, ActivityViewSet,
    ReminderViewSet, UserViewSet, CustomFieldViewSet, CampaignViewSet,
    LeadDocumentViewSet, IntegrationViewSet, WorkflowViewSet, WorkflowLogViewSet,
    CallRecordViewSet, InternalTaskViewSet,
    LeadAuditLogViewSet, SheetImportView
)
from rest_framework.routers import DefaultRouter
from .views_rbac import CatalogView, MatrixView, RoleAuditLogViewSet, RoleViewSet
from .views_vault import LostReasonViewSet, LostVaultViewSet
from .views_incentives import CourseViewSet, IncentiveViewSet, SplitRuleViewSet
from .views_catalog import BrochureViewSet, CollegeImageViewSet, CollegeViewSet, CourseIntakeViewSet, UniversityViewSet
from .views_library import StageLibraryViewSet
from .views_messaging import MessagingViewSet
from .views_sales import MatchPhones, MyDay, MyFollowUps, RecentCalls, SalesTargetViewSet, TeamActivity, TeamReport
from .views_calllists import CallListViewSet
from .views_application import LeadApplicationView, public_application
from .views_fees import AdmissionList, AdmissionPayments, BatchViewSet, CancelPayment, LeadAdmission, Receipt
from . import views_public, views_partner, views_student, views_reports

router = DefaultRouter()
router.register(r'leads', LeadViewSet, basename='lead')
router.register(r'stages', LeadStageViewSet)
router.register(r'pipelines', PipelineViewSet, basename='pipeline')
router.register(r'stage-library', StageLibraryViewSet, basename='stage-library')
router.register(r'pipeline-fields', PipelineFieldViewSet, basename='pipeline-field')
router.register(r'activities', ActivityViewSet, basename='activity')
router.register(r'reminders', ReminderViewSet, basename='reminder')
router.register(r'users', UserViewSet)
router.register(r'custom-fields', CustomFieldViewSet, basename='customfield')
router.register(r'campaigns', CampaignViewSet, basename='campaign')
router.register(r'documents', LeadDocumentViewSet, basename='document')
router.register(r'integrations', IntegrationViewSet, basename='integration')
router.register(r'messaging', MessagingViewSet, basename='messaging')
router.register(r'workflows', WorkflowViewSet, basename='workflow')
router.register(r'workflow-logs', WorkflowLogViewSet, basename='workflow-log')
router.register(r'call-records', CallRecordViewSet, basename='call-record')
router.register(r'internal-tasks', InternalTaskViewSet, basename='internal-task')
router.register(r'audit-logs', LeadAuditLogViewSet, basename='audit-log')
router.register(r'roles', RoleViewSet, basename='role')
router.register(r'lost-reasons', LostReasonViewSet, basename='lost-reason')
router.register(r'lost-vault', LostVaultViewSet, basename='lost-vault')
router.register(r'courses', CourseViewSet, basename='course')
router.register(r'split-rules', SplitRuleViewSet, basename='split-rule')
router.register(r'incentives', IncentiveViewSet, basename='incentive')
router.register(r'call-lists', CallListViewSet, basename='call-list')
router.register(r'batches', BatchViewSet, basename='batch')
router.register(r'sales-targets', SalesTargetViewSet, basename='sales-target')
router.register(r'colleges', CollegeViewSet, basename='college')
router.register(r'course-intakes', CourseIntakeViewSet, basename='course-intake')
router.register(r'brochures', BrochureViewSet, basename='brochure')
router.register(r'universities', UniversityViewSet, basename='university')
router.register(r'college-images', CollegeImageViewSet, basename='college-image')
router.register(r'rbac/audit', RoleAuditLogViewSet, basename='rbac-audit')

# Explicit paths must come BEFORE the router: otherwise `leads/<pk>/` swallows
# `leads/sheet_import/` (pk='sheet_import') and the webhook is unreachable.
urlpatterns = [
    path('leads/sheet_import/', SheetImportView.as_view(), name='sheet-import'),
    path('leads/<int:pk>/admission/', LeadAdmission.as_view(), name='lead-admission'),
    path('admissions/', AdmissionList.as_view(), name='admission-list'),
    path('admissions/<int:pk>/payments/', AdmissionPayments.as_view(), name='admission-payments'),
    path('payments/<int:pk>/cancel/', CancelPayment.as_view(), name='payment-cancel'),
    path('payments/<int:pk>/receipt/', Receipt.as_view(), name='payment-receipt'),
    path('leads/<int:pk>/application/', LeadApplicationView.as_view(), name='lead-application'),
    path('public/application/<str:token>/', public_application, name='public-application'),
    path('rbac/catalog/', CatalogView.as_view(), name='rbac-catalog'),
    path('rbac/matrix/', MatrixView.as_view(), name='rbac-matrix'),
    # Public website API (no login, read-only, plus the inquiry form)
    path('public/colleges/', views_public.colleges, name='public-colleges'),
    path('public/colleges/<slug:slug>/', views_public.college_detail, name='public-college'),
    path('public/courses/', views_public.courses, name='public-courses'),
    path('public/courses/<slug:slug>/', views_public.course_detail, name='public-course'),
    path('public/compare/', views_public.compare, name='public-compare'),
    path('public/cities/', views_public.cities, name='public-cities'),
    path('public/brochures/<int:pk>/download/', views_public.brochure_download, name='public-brochure'),
    path('public/universities/', views_public.universities, name='public-universities'),
    path('public/college-images/<int:pk>/', views_public.college_image, name='public-college-image'),
    path('public/sitemap.xml', views_public.sitemap, name='public-sitemap'),
    path('public/inquiries/', views_public.inquiry, name='public-inquiry'),
    # B2B partner portal (outside users: their own referrals only)
    path('partner/leads/', views_partner.PartnerLeads.as_view(), name='partner-leads'),
    path('partner/leads/<int:pk>/', views_partner.PartnerLeadDetail.as_view(), name='partner-lead'),
    path('partner/leads/<int:pk>/certificates/', views_partner.PartnerCertificates.as_view(), name='partner-certificates'),
    path('partner/earnings/', views_partner.PartnerEarnings.as_view(), name='partner-earnings'),
    # Role dashboards and reports (server-side, same visibility rule as every lead query)
    path('my-day/', MyDay.as_view(), name='my-day'),
    path('my-followups/', MyFollowUps.as_view(), name='my-followups'),
    path('match-phones/', MatchPhones.as_view(), name='match-phones'),
    path('recent-calls/', RecentCalls.as_view(), name='recent-calls'),
    path('team-report/', TeamReport.as_view(), name='team-report'),
    path('team-report/<int:person>/', TeamReport.as_view(), name='team-report-person'),
    path('team-activity/', TeamActivity.as_view(), name='team-activity'),
    path('dashboard/overview/', views_reports.Overview.as_view(), name='dashboard-overview'),
    path('reports/funnel/', views_reports.Funnel.as_view(), name='report-funnel'),
    path('reports/sources/', views_reports.Sources.as_view(), name='report-sources'),
    path('reports/lost-reasons/', views_reports.LostReasons.as_view(), name='report-lost-reasons'),
    path('reports/payouts/', views_reports.Payouts.as_view(), name='report-payouts'),
    path('reports/evidence/', views_reports.Evidence.as_view(), name='report-evidence'),
    # Student portal (outside users: their own journey only)
    path('student/me/', views_student.StudentMe.as_view(), name='student-me'),
    path('student/brochures/<int:pk>/download/', views_student.StudentBrochureDownload.as_view(), name='student-brochure'),
] + router.urls

