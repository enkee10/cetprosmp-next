'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  Divider,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Box,
} from '@mui/material';
import AccountBalanceIcon from '@mui/icons-material/AccountBalance';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import AssessmentIcon from '@mui/icons-material/Assessment';
import ArticleIcon from '@mui/icons-material/Article';
import AssignmentIcon from '@mui/icons-material/Assignment';
import AutoStoriesIcon from '@mui/icons-material/AutoStories';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import CategoryIcon from '@mui/icons-material/Category';
import BusinessIcon from '@mui/icons-material/Business';
import EventNoteIcon from '@mui/icons-material/EventNote';
import EditNoteIcon from '@mui/icons-material/EditNote';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import FactoryIcon from '@mui/icons-material/Factory';
import FamilyRestroomIcon from '@mui/icons-material/FamilyRestroom';
import LockPersonIcon from '@mui/icons-material/LockPerson';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import PeopleIcon from '@mui/icons-material/People';
import PsychologyIcon from '@mui/icons-material/Psychology';
import SchoolIcon from '@mui/icons-material/School';
import ScheduleIcon from '@mui/icons-material/Schedule';
import SettingsApplicationsIcon from '@mui/icons-material/SettingsApplications';
import TuneIcon from '@mui/icons-material/Tune';
import TrackChangesIcon from '@mui/icons-material/TrackChanges';
import ViewModuleIcon from '@mui/icons-material/ViewModule';
import FullCustomAccordion, {
  CustomList,
} from '../FullCustomAccordion/FullCustomAccordion2';

export type IntranetMenuItem = {
  id: string;
  permission?: string;
  title: string;
  path: string;
  icon: React.ReactNode;
  divider?: boolean;
};

export type IntranetMenuSection = {
  id: string;
  title: string;
  icon: React.ReactNode;
  items: IntranetMenuItem[];
};

interface Props {
  openAccordions: string[];
  handleAccordionChange: (id: string, ancestors: string[]) => void;
  showRoot?: boolean;
  sections?: IntranetMenuSection[];
  variant?: 'intranetPage' | 'mobileDrawer';
}

const rootId = 'intranet';

const isMenuItemActive = (itemPath: string, pathname: string, searchParams: URLSearchParams) => {
  const [itemPathname, itemQuery = ''] = itemPath.split('?');
  const isSamePath = pathname === itemPathname || pathname.startsWith(`${itemPathname}/`);
  if (!isSamePath) return false;
  if (!itemQuery) return true;

  const itemParams = new URLSearchParams(itemQuery);
  return Array.from(itemParams.entries()).every(([key, value]) => searchParams.get(key) === value);
};

const intranetPageIvory = '#fff8e8';
const intranetMenuTextColor = 'rgba(255, 248, 232, 0.82)';
const intranetMenuActiveBg = 'rgba(255, 248, 232, 0.12)';
const intranetMenuHoverBg = 'rgba(255, 248, 232, 0.08)';
const mobileDrawerMenuTextColor = '#000';
const mobileDrawerMenuActiveBg = 'rgba(49, 133, 21, 0.18)';
const mobileDrawerMenuHoverBg = 'rgba(49, 133, 21, 0.1)';

export const menuSections: IntranetMenuSection[] = [
  {
    id: 'entidades',
    title: 'Entidades',
    icon: <AccountTreeIcon />,
    items: [
      { id: 'datos-generales', title: 'Datos Generales', path: '/intranet/datos-generales', icon: <BusinessIcon /> },
      { id: 'sectores', title: 'Sectores', path: '/intranet/sectores', icon: <FactoryIcon /> },
      { id: 'familias', title: 'Familias', path: '/intranet/familias', icon: <FamilyRestroomIcon /> },
      { id: 'act-economicas', title: 'Actividades Econ\u00f3micas', path: '/intranet/act-economicas', icon: <AccountBalanceIcon /> },
      { id: 'especialidades', title: 'Especialidades', path: '/intranet/especialidades', icon: <AutoStoriesIcon /> },
      { id: 'carreras', title: 'Carreras', path: '/intranet/carreras', icon: <SchoolIcon /> },
      { id: 'planes', title: 'Planes', path: '/intranet/planes', icon: <AssignmentIcon /> },
      { id: 'modulos', title: 'M\u00f3dulos', path: '/intranet/modulos', icon: <ViewModuleIcon /> },
      { id: 'grupos', title: 'Grupos', path: '/intranet/grupos', icon: <PeopleIcon /> },
      { id: 'grupo-modulos', title: 'Grupos-Modulo', path: '/intranet/grupo-modulos', icon: <AccountTreeIcon /> },
      { id: 'calendarios', title: 'Calendarios', path: '/intranet/calendarios', icon: <EventNoteIcon /> },
      { id: 'competencias', title: 'Competencias', path: '/intranet/competencias', icon: <TrackChangesIcon /> },
      { id: 'unidades-didacticas', title: 'Unidades', path: '/intranet/unidades-didacticas', icon: <MenuBookIcon /> },
      { id: 'capacidades-terminales', title: 'Capacidades', path: '/intranet/capacidades-terminales', icon: <TrackChangesIcon /> },
      { id: 'indicadores-capacidad', title: 'Indicadores', path: '/intranet/indicadores-capacidad', icon: <FactCheckIcon /> },
      { id: 'aprendizajes', title: 'Aprendizajes', path: '/intranet/aprendizajes', icon: <PsychologyIcon /> },
      { id: 'actividades', title: 'Actividades', path: '/intranet/actividades', icon: <EventNoteIcon /> },
    ],
  },
  {
    id: 'miselanea',
    title: 'Miscel\u00e1nea',
    icon: <CategoryIcon />,
    items: [
      { id: 'calendario', title: 'Calendario', path: '/intranet/calendario', icon: <CalendarMonthIcon /> },
      { id: 'anios', title: 'A\u00f1os', path: '/intranet/anios', icon: <CalendarMonthIcon /> },
      { id: 'semestres', title: 'Semestres', path: '/intranet/semestres', icon: <ScheduleIcon /> },
      { id: 'tipos-carrera', title: 'Tipos de Carrera', path: '/intranet/tipos-carrera', icon: <CategoryIcon /> },
      { id: 'editor-documentos', title: 'Editor de Documentos', path: '/intranet/editor-documentos', icon: <EditNoteIcon /> },
      { id: 'turnos', title: 'Turnos', path: '/intranet/turnos', icon: <ScheduleIcon /> },
      { id: 'horarios', title: 'Horarios', path: '/intranet/horarios', icon: <ScheduleIcon /> },
      { id: 'materiales', title: 'Recursos', path: '/intranet/materiales', icon: <CategoryIcon /> },
      { id: 'eventos', title: 'Eventos', path: '/intranet/eventos', icon: <EventNoteIcon /> },
    ],
  },
  {
    id: 'registros',
    title: 'Registros',
    icon: <AssignmentIcon />,
    items: [
      { id: 'estructura-academica', title: 'Programaci\u00f3n Curricular', path: '/intranet/estructura-academica', icon: <AccountTreeIcon /> },
      { id: 'matriculas', title: 'Matr\u00edculas', path: '/intranet/matriculas', icon: <AssignmentIcon /> },
      { id: 'registro-auxiliar', title: 'Registro Auxiliar', path: '/intranet/registro-auxiliar', icon: <FactCheckIcon /> },
      { id: 'personal', title: 'Personal', path: '/intranet/personal', icon: <PeopleIcon /> },
      { id: 'users', title: 'Users', path: '/intranet/users', icon: <PeopleIcon /> },
      { id: 'roles', title: 'Roles', path: '/intranet/roles', icon: <LockPersonIcon /> },
    ],
  },
  {
    id: 'inventarios',
    title: 'Inventarios',
    icon: <Inventory2OutlinedIcon />,
    items: [
      { id: 'inventarios', title: 'Ambientes', path: '/intranet/inventarios', icon: <BusinessIcon /> },
      { id: 'inventarios-comunes', permission: 'inventarios', title: 'Comunes', path: '/intranet/comunes', icon: <Inventory2OutlinedIcon /> },
      { id: 'inventarios-bienes', permission: 'inventarios', title: 'Bienes', path: '/intranet/bienes', icon: <Inventory2OutlinedIcon /> },
      { id: 'inventarios-etiquetas', permission: 'inventarios', title: 'Etiquetas', path: '/intranet/etiquetas', icon: <LocalOfferOutlinedIcon /> },
    ],
  },
  {
    id: 'reportes',
    title: 'Reportes',
    icon: <AssessmentIcon />,
    items: [
      { id: 'documentos-reportes', title: 'Nominas y Actas', path: '/intranet/reportes/documentos', icon: <ArticleIcon /> },
      { id: 'certificados-titulos', title: 'Certificados y Titulos', path: '/intranet/reportes/certificados-titulos', icon: <SchoolIcon /> },
      { id: 'diplomas', title: 'Diplomas', path: '/intranet/reportes/diplomas', icon: <SchoolIcon /> },
      { id: 'reportes-parte-diario', title: 'Parte diario', path: '/intranet/reportes/parte-diario', icon: <AssessmentIcon /> },
    ],
  },
  {
    id: 'mantenimiento',
    title: 'Mantenimiento',
    icon: <SettingsApplicationsIcon />,
    items: [
      { id: 'permisos', title: 'Permisos', path: '/intranet/mantenimiento/permisos', icon: <LockPersonIcon /> },
      { id: 'settings', title: 'Settings', path: '/intranet/mantenimiento/settings', icon: <TuneIcon /> },
    ],
  },
];

function SectionTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <Box
      component="span"
      sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, pl: 0.75, fontWeight: 700 }}
    >
      <Box
        component="span"
        sx={{
          display: 'flex',
          color: 'inherit',
          '& svg': { fontSize: 21.5, fontWeight: 700, stroke: 'currentColor', strokeWidth: 0.3 },
        }}
      >
        {icon}
      </Box>
      <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 700 }}>
        {title}
      </Box>
    </Box>
  );
}

function IntranetMenuItems({
  items,
  variant = 'intranetPage',
}: {
  items: IntranetMenuItem[];
  variant?: Props['variant'];
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isMobileDrawer = variant === 'mobileDrawer';
  const textColor = isMobileDrawer ? mobileDrawerMenuTextColor : intranetMenuTextColor;
  const activeTextColor = isMobileDrawer ? mobileDrawerMenuTextColor : intranetPageIvory;
  const activeBg = isMobileDrawer ? mobileDrawerMenuActiveBg : intranetMenuActiveBg;
  const hoverBg = isMobileDrawer ? mobileDrawerMenuHoverBg : intranetMenuHoverBg;

  if (items.length === 0) {
    return null;
  }

  return (
    <CustomList>
      {items.map((item) => {
        if (item.divider) {
          return (
            <Divider
              key={item.id}
              component="li"
              sx={{
                my: 0.75,
                borderColor: variant === 'mobileDrawer' ? 'rgba(0,0,0,0.16)' : 'rgba(255,248,232,0.18)',
              }}
            />
          );
        }

        const active = isMenuItemActive(item.path, pathname, searchParams);

        return (
          <ListItem key={item.id} disablePadding>
            <ListItemButton
              component={Link}
              href={item.path}
              selected={active}
              sx={{
                minHeight: 40,
                alignItems: 'flex-start',
                px: 1,
                py: 0.5,
                borderRadius: 1,
                bgcolor: active ? activeBg : 'transparent',
                '&:hover': {
                  bgcolor: active ? activeBg : hoverBg,
                },
              }}
            >
              <ListItemIcon sx={{ minWidth: 34, color: active ? activeTextColor : textColor }}>
                {item.icon}
              </ListItemIcon>
              <ListItemText
                primary={item.title}
                primaryTypographyProps={{
                  fontSize: 13,
                  fontWeight: active ? 900 : 400,
                  color: active ? activeTextColor : textColor,
                  sx: {
                    whiteSpace: 'normal',
                    overflowWrap: 'anywhere',
                    overflow: 'visible',
                    textOverflow: 'clip',
                    lineHeight: 1.25,
                  },
                }}
              />
            </ListItemButton>
          </ListItem>
        );
      })}
    </CustomList>
  );
}

export default function AcordionIntranet({
  openAccordions,
  handleAccordionChange,
  showRoot = true,
  sections: intranetSections = menuSections,
  variant = 'intranetPage',
}: Props) {
  const rootAncestors = showRoot ? [rootId] : [];
  const visibleSections = React.useMemo(
    () => intranetSections.filter((section) => section.items.length > 0),
    [intranetSections],
  );

  const sections = (
    <>
      {visibleSections.map((section) => {
        const sectionId = `${rootId}-${section.id}`;

        return (
          <FullCustomAccordion
            key={sectionId}
            id={sectionId}
            title={<SectionTitle icon={section.icon} title={section.title} />}
            ancestors={rootAncestors}
            expanded={openAccordions.includes(sectionId)}
            onChange={() => handleAccordionChange(sectionId, rootAncestors)}
          >
            <IntranetMenuItems items={section.items} variant={variant} />
          </FullCustomAccordion>
        );
      })}
    </>
  );

  if (!showRoot) {
    return sections;
  }

  return (
    <FullCustomAccordion
      id={rootId}
      title="Intranet"
      ancestors={[]}
      expanded={openAccordions.includes(rootId)}
      onChange={() => handleAccordionChange(rootId, [])}
    >
      {sections}
    </FullCustomAccordion>
  );
}
