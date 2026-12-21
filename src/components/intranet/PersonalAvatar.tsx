'use client';

import { Avatar, Box } from '@mui/material';

export default function PersonalAvatar({ src, nombre }: { src?: string | null; nombre?: string | null }) {
  return <Box sx={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', py: 0 }}>
    <Avatar src={src?.trim() || undefined} alt={nombre || 'Personal'} sx={{
      width: 48, height: 48, fontSize: 16, fontWeight: 700, color: '#ffffff', bgcolor: 'transparent',
      background: 'linear-gradient(180deg, #8fd8ff 0%, #ffffff 100%)',
    }} imgProps={{ referrerPolicy: 'no-referrer', style: { objectFit: 'contain' } }}>
      {(nombre || 'P').trim().slice(0, 1).toUpperCase()}
    </Avatar>
  </Box>;
}
