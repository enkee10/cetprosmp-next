import { createTheme } from '@mui/material/styles';

const theme = createTheme({
    breakpoints: {
        values: {
            xs: 0,
            sm: 450,
            md: 750,
            lg: 1050,
            xl: 1200,
        },
    },
    components: {
        MuiTypography: {
            styleOverrides: {
                root: ({ ownerState }) => (
                    ownerState.variant === 'h4' && ownerState.component === 'h1'
                        ? {
                            fontSize: '28px',
                            '@media (min-width: 900px)': {
                                fontSize: '34px',
                            },
                        }
                        : {}
                ),
            },
        },
    },
    palette: {
        mode: 'light',
        primary: {
            main: '#1976d2',
        },
        secondary: {
            main: '#9c27b0',
        },
    },
});

export default theme;
